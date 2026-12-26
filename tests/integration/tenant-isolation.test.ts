import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSystem, withTenant } from "@/server/platform/db";
import { getPrisma } from "@/server/platform/db/client";
import { postgresErrorCode } from "@/server/platform/db/errors";
import { expectDatabaseError, PG } from "../support/database-errors";
import {
  adminDb,
  appointmentData,
  createBusiness,
  createBusinessWithEverything,
  createMember,
  type BusinessFixture,
} from "../support/fixtures";

// Lida do catálogo, para que uma tabela nova entre no teste sozinha.
const tenantTables = (
  await adminDb.$queryRaw<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'tenant_id' ORDER BY 1`
).map(({ name }) => name);

let mine: BusinessFixture;
let other: BusinessFixture;
beforeAll(async () => {
  [mine, other] = await Promise.all([
    createBusinessWithEverything(),
    createBusinessWithEverything(),
  ]);
});

const asMe = (sql: string, ...values: unknown[]) =>
  withTenant(mine.tenantId, (db) => db.$executeRawUnsafe(sql, ...values));

/** Zero linhas ou "permission denied": as duas respostas protegem o outro negócio. */
async function expectUntouched(operation: Promise<number>) {
  const outcome = await operation.catch((error: unknown) => postgresErrorCode(error) ?? error);
  expect([0, PG.permissionDenied]).toContain(outcome);
}

describe.each(tenantTables)("tabela %s", (table) => {
  it("um negócio não lê, altera, apaga nem insere dados de outro", async () => {
    const [row] = await adminDb.$queryRawUnsafe<{ data: unknown }[]>(
      `SELECT to_jsonb(t) AS data FROM ${table} t WHERE tenant_id = $1::uuid LIMIT 1`,
      other.tenantId,
    );
    // Sem linha alheia para proteger, o teste passaria sem provar nada.
    if (!row) throw new Error(`Inclua ${table} em createBusinessWithEverything.`);

    const theirs = `${table} WHERE tenant_id = $1::uuid`;
    await expectUntouched(asMe(`SELECT 1 FROM ${theirs}`, other.tenantId));
    await expectUntouched(
      asMe(`UPDATE ${table} SET tenant_id = tenant_id WHERE tenant_id = $1::uuid`, other.tenantId),
    );
    await expectUntouched(asMe(`DELETE FROM ${theirs}`, other.tenantId));
    await expectDatabaseError(
      asMe(
        `INSERT INTO ${table} SELECT * FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`,
        JSON.stringify(row.data),
      ),
      PG.permissionDenied,
    );
  });
});

describe("withTenant", () => {
  it("devolve só o que é do negócio, mesmo sem filtro na consulta", async () => {
    const customers = await withTenant(mine.tenantId, (db) => db.customer.findMany());
    expect(customers.map(({ id }) => id)).toEqual([mine.customer.id]);
  });

  it("mostra só o próprio negócio e a própria equipe", async () => {
    const { user } = await createMember(mine.tenantId);
    await createMember(other.tenantId);

    const { tenants, team } = await withTenant(mine.tenantId, async (db) => ({
      tenants: await db.tenant.findMany(),
      team: await db.user.findMany({ select: { id: true } }),
    }));
    const members = await adminDb.membership.findMany({ where: { tenantId: mine.tenantId } });
    expect(tenants.map(({ id }) => id)).toEqual([mine.tenantId]);
    expect(team.map(({ id }) => id)).toContain(user.id);
    expect(team.map(({ id }) => id).sort()).toEqual(members.map(({ userId }) => userId).sort());
  });

  it("não lê o hash da senha nem da própria equipe", async () => {
    await expectDatabaseError(
      withTenant(mine.tenantId, (db) => db.user.findMany({ select: { passwordHash: true } })),
      PG.permissionDenied,
    );
  });

  it("não registra nem troca número de WhatsApp, só liga e desliga o seu", async () => {
    const data = { tenantId: mine.tenantId, provider: "fake", externalId: "de-outro" } as const;
    await expectDatabaseError(
      withTenant(mine.tenantId, (db) => db.messagingChannel.create({ data })),
      PG.permissionDenied,
    );
    await expectDatabaseError(
      asMe("UPDATE messaging_channels SET external_id = 'de-outro'"),
      PG.permissionDenied,
    );
    expect(await asMe("UPDATE messaging_channels SET active = false")).toBe(1);
  });

  it("muda o papel de alguém da equipe, mas não cria vínculo nem o passa a outra pessoa", async () => {
    const { membership, user } = await createMember(mine.tenantId, { role: "staff" });
    const { user: outsider } = await createMember(other.tenantId);
    await expectDatabaseError(
      withTenant(mine.tenantId, (db) =>
        db.membership.create({
          data: { tenantId: mine.tenantId, userId: outsider.id, role: "owner" },
        }),
      ),
      PG.permissionDenied,
    );
    await expectDatabaseError(
      asMe("UPDATE memberships SET user_id = $1::uuid WHERE id = $2::uuid", user.id, membership.id),
      PG.permissionDenied,
    );
    const promoted = await withTenant(mine.tenantId, (db) =>
      db.membership.update({ where: { id: membership.id }, data: { role: "admin" } }),
    );
    expect(promoted.role).toBe("admin");
  });

  it("apaga o texto da mensagem e a saída da IA no prazo, sem reescrever o registro da IA", async () => {
    expect(await asMe("UPDATE messages SET body = NULL")).toBe(1);
    expect(await asMe("UPDATE ai_runs SET output = NULL")).toBe(1);
    await expectDatabaseError(asMe("UPDATE ai_runs SET model = 'x'"), PG.permissionDenied);
  });

  it("não consegue se tirar da suspensão", async () => {
    await expectDatabaseError(
      withTenant(mine.tenantId, (db) =>
        db.tenant.update({ where: { id: mine.tenantId }, data: { status: "active" } }),
      ),
      PG.permissionDenied,
    );
  });

  it("não reescreve a auditoria, só acrescenta", async () => {
    await expectDatabaseError(asMe("UPDATE audit_logs SET action = 'x'"), PG.permissionDenied);
    await expectDatabaseError(asMe("DELETE FROM audit_logs"), PG.permissionDenied);
    const entry = await withTenant(mine.tenantId, (db) =>
      db.auditLog.create({
        data: {
          tenantId: mine.tenantId,
          entityType: "appointment",
          entityId: mine.tenantId,
          action: "cancelled",
          actorType: "user",
        },
      }),
    );
    expect(entry.action).toBe("cancelled");
  });

  it("transações simultâneas de negócios diferentes não se misturam", async () => {
    const reads = Array.from({ length: 20 }, (_, index) => {
      const { tenantId } = index % 2 ? mine : other;
      return withTenant(tenantId, async (db) => {
        const customers = await db.customer.findMany({ select: { tenantId: true } });
        return customers.length > 0 && customers.every((row) => row.tenantId === tenantId);
      });
    });
    expect(await Promise.all(reads)).toEqual(Array.from({ length: 20 }, () => true));
  });
});

describe("chaves estrangeiras compostas", () => {
  it.each(["professional", "service", "customer"] as const)(
    "nem o dono do banco agenda com %s de outro negócio",
    async (borrowed) => {
      const business = await createBusiness();
      const startsAt = new Date("2027-05-03T12:00:00Z");
      const mixed = { ...business, [borrowed]: other[borrowed] };
      await expectDatabaseError(
        adminDb.appointment.create({ data: appointmentData(mixed, { startsAt }) }),
        PG.foreignKeyViolation,
      );
    },
  );
});

describe("acesso fora do combinado", () => {
  it("falha com erro, em vez de voltar vazio, quando alguém esquece withTenant", async () => {
    await expectDatabaseError(getPrisma().customer.findMany(), PG.permissionDenied);
  });

  it("a conexão volta para o pool sem o papel nem o negócio da transação anterior", async () => {
    await Promise.all(
      Array.from({ length: 10 }, () => withTenant(mine.tenantId, (db) => db.customer.count())),
    );
    const leftovers = await Promise.all(
      Array.from(
        { length: 10 },
        () =>
          getPrisma().$queryRaw<{ role: string; tenant: string | null }[]>`
          SELECT current_user::text AS role,
                 nullif(current_setting('app.tenant_id', true), '') AS tenant`,
      ),
    );
    expect(new Set(leftovers.map((rows) => JSON.stringify(rows[0])))).toEqual(
      new Set([JSON.stringify({ role: "agendaia_app", tenant: null })]),
    );
  });

  const REACHED_BY_SYSTEM = [
    ...["member_invites", "memberships", "messaging_channels"],
    ...["outbox_events", "sessions", "tenant_slugs"],
  ];
  it.each(tenantTables.filter((table) => !REACHED_BY_SYSTEM.includes(table)))(
    "withSystem não alcança %s",
    async (table) => {
      await expectDatabaseError(
        // SystemDb já esconde estes modelos; aqui interessa o que o banco responde.
        withSystem((db) =>
          (db as unknown as typeof adminDb).$queryRawUnsafe(`SELECT 1 FROM ${table}`),
        ),
        PG.permissionDenied,
      );
    },
  );

  it("withSystem descobre de quem é um número, mas não o lê inteiro nem o altera", async () => {
    const channels = await withSystem((db) =>
      db.messagingChannel.findMany({
        select: { id: true, tenantId: true, provider: true, externalId: true, active: true },
      }),
    );
    const owners = new Set(channels.map(({ tenantId }) => tenantId));
    expect(owners.has(mine.tenantId) && owners.has(other.tenantId)).toBe(true);

    await expectDatabaseError(
      withSystem((db) => db.$queryRaw`SELECT display_phone FROM messaging_channels`),
      PG.permissionDenied,
    );
    await expectDatabaseError(
      withSystem((db) => db.$queryRaw`UPDATE messaging_channels SET active = false`),
      PG.permissionDenied,
    );
  });

  it("withSystem sabe quais eventos do outbox pegar, mas não lê o conteúdo nem os altera", async () => {
    const events = await withSystem(
      (db) => db.$queryRaw<{ tenantId: string }[]>`
        SELECT id, tenant_id AS "tenantId", status, available_at FROM outbox_events`,
    );
    const owners = new Set(events.map(({ tenantId }) => tenantId));
    expect(owners.has(mine.tenantId) && owners.has(other.tenantId)).toBe(true);

    await expectDatabaseError(
      withSystem((db) => db.$queryRaw`SELECT payload FROM outbox_events`),
      PG.permissionDenied,
    );
    await expectDatabaseError(
      withSystem((db) => db.$queryRaw`UPDATE outbox_events SET status = 'done'`),
      PG.permissionDenied,
    );
  });
});

describe("quem entra na equipe e quem troca a senha, do lado do banco", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const [yesterday, tomorrow] = [new Date(Date.now() - DAY_MS), new Date(Date.now() + DAY_MS)];
  const newEmail = () => `porta-${randomUUID()}@exemplo.test`;
  const inviteTo = (email: string) =>
    adminDb.memberInvite.create({
      data: {
        ...{ tenantId: mine.tenantId, email, role: "staff", expiresAt: tomorrow },
        professionalId: mine.professional.id,
      },
    });

  it("conta só nasce com um convite em aberto para aquele e-mail", async () => {
    const email = newEmail();
    const create = () =>
      withSystem((db) =>
        db.user.create({ data: { email, name: "Nova", passwordHash: "x" }, select: { id: true } }),
      );
    await expectDatabaseError(create(), PG.permissionDenied);
    const { id } = await inviteTo(email);
    await adminDb.memberInvite.update({ where: { id }, data: { revokedAt: new Date() } });
    await expectDatabaseError(create(), PG.permissionDenied);
    await adminDb.memberInvite.update({
      where: { id },
      data: { revokedAt: null, expiresAt: yesterday },
    });
    await expectDatabaseError(create(), PG.permissionDenied);
    await adminDb.memberInvite.update({ where: { id }, data: { expiresAt: tomorrow } });
    expect((await create()).id).toEqual(expect.any(String));
  });

  it("vínculo só nasce com o que o convite deu", async () => {
    const { id: userId, email } = await adminDb.user.create({
      data: { email: newEmail(), name: "Convidada", passwordHash: "x" },
    });
    const { id } = await inviteTo(email);
    const { id: colleague } = await adminDb.professional.create({
      data: { tenantId: mine.tenantId, name: "Colega" },
    });
    const invited = {
      ...{ userId, tenantId: mine.tenantId, role: "staff" as const },
      ...{ professionalId: null, canViewAllSchedules: false },
    };
    const join = (extra: object = {}) =>
      withSystem((db) =>
        db.membership.create({ data: { ...invited, ...extra }, select: { id: true } }),
      );
    for (const extra of [
      { role: "owner" },
      { canViewAllSchedules: true },
      { professionalId: colleague },
      { tenantId: other.tenantId },
    ]) {
      await expectDatabaseError(join(extra), PG.permissionDenied);
    }
    await adminDb.memberInvite.update({ where: { id }, data: { expiresAt: yesterday } });
    await expectDatabaseError(join(), PG.permissionDenied);
    await adminDb.memberInvite.update({ where: { id }, data: { expiresAt: tomorrow } });
    expect((await join()).id).toEqual(expect.any(String));
  });

  it("senha só muda com um pedido em aberto da própria pessoa", async () => {
    const [asked, silent] = [
      await createMember(mine.tenantId),
      await createMember(mine.tenantId),
    ].map(({ user }) => user.id);
    const { id } = await adminDb.passwordReset.create({
      data: { userId: asked ?? "", tokenHash: randomUUID(), expiresAt: tomorrow },
    });
    const change = async (userId?: string) =>
      (
        await withSystem((db) =>
          db.user.updateMany({ where: { id: userId ?? "" }, data: { passwordHash: "trocada" } }),
        )
      ).count;
    expect(await change(silent)).toBe(0);
    await adminDb.passwordReset.update({ where: { id }, data: { expiresAt: yesterday } });
    expect(await change(asked)).toBe(0);
    await adminDb.passwordReset.update({ where: { id }, data: { expiresAt: tomorrow } });
    expect(await change(asked)).toBe(1);
    await adminDb.passwordReset.update({ where: { id }, data: { usedAt: new Date() } });
    expect(await change(asked)).toBe(0);
  });
});
