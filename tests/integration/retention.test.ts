import { randomUUID } from "node:crypto";
import { subDays, subMinutes } from "date-fns";
import { beforeEach, describe, expect, it } from "vitest";
import { PATCH as savePeriods } from "@/app/api/business/privacy/route";
import { cleanUpBusiness } from "@/server/modules/privacy/clean-up";
import { withTenant } from "@/server/platform/db";
import { signIn } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createOpenBusiness,
  uniquePhone,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { untilBlocking } from "../support/locks";
import { processEvents } from "../support/outbox";
import { NOW } from "../support/scheduling";

const TEXT_LIMIT = subDays(NOW, 30);
const EVENT_LIMIT = subDays(NOW, 90);
const CUSTOMER_LIMIT = subDays(NOW, 90);

let business: OpenBusinessFixture;
let tenantId: string;
beforeEach(async () => {
  business = await createOpenBusiness({
    settings: { messageRetentionDays: 30, inactiveCustomerRetentionDays: 90 },
  });
  tenantId = business.tenantId;
});

const createConversation = (lastMessageAt: Date, customerId = business.customer.id) =>
  adminDb.conversation.create({
    data: { tenantId, customerId, channelId: business.channel.id, status: "closed", lastMessageAt },
  });

async function createMessage(createdAt: Date) {
  const { id: conversationId } = await createConversation(createdAt);
  return adminDb.message.create({
    data: {
      tenantId,
      conversationId,
      direction: "inbound",
      status: "received",
      authorType: "customer",
      body: "Oi",
      externalId: `wamid.${randomUUID()}`,
      quotedId: `wamid.${randomUUID()}`,
      createdAt,
      handledAt: createdAt,
    },
  });
}

const createEvent = (data: {
  status: "pending" | "processing" | "done" | "dead";
  processedAt?: Date;
  dismissedAt?: Date;
}) =>
  adminDb.outboxEvent.create({
    data: { tenantId, type: "teste", payload: {}, dedupeKey: randomUUID(), ...data },
  });

const readEvent = (id: string) =>
  adminDb.outboxEvent.findUnique({ where: { id }, select: { id: true, status: true } });

/** Cria algo que vence no instante dado e devolve como ler o que sobrou: nulo se nada. */
type Expiring = (at: Date) => Promise<() => Promise<unknown>>;

const EXPIRING: [what: string, limit: Date, create: Expiring][] = [
  [
    "o texto e os IDs de uma mensagem",
    TEXT_LIMIT,
    async (createdAt) => {
      const { id } = await createMessage(createdAt);
      return async () => {
        const message = await adminDb.message.findUniqueOrThrow({ where: { id } });
        const { body, externalId, quotedId } = message;
        return [body, externalId, quotedId].filter(Boolean).join() || null;
      };
    },
  ],
  [
    "o que a IA entendeu",
    TEXT_LIMIT,
    async (createdAt) => {
      const { id: conversationId } = await createConversation(createdAt);
      const { id } = await adminDb.aiRun.create({
        data: {
          tenantId,
          conversationId,
          provider: "fake",
          model: "fake",
          promptVersion: "v1",
          status: "succeeded",
          latencyMs: 1,
          output: { entities: { client_name: "Zuleica" } },
          createdAt,
        },
      });
      return async () => (await adminDb.aiRun.findUniqueOrThrow({ where: { id } })).output;
    },
  ],
  [
    "o motivo de um bloqueio",
    TEXT_LIMIT,
    async (endsAt) => {
      const { id } = await adminDb.timeBlock.create({
        data: { tenantId, startsAt: subDays(endsAt, 1), endsAt, reason: "Médico" },
      });
      return async () => (await adminDb.timeBlock.findUniqueOrThrow({ where: { id } })).reason;
    },
  ],
  [
    "um código por telefone",
    NOW,
    async (expiresAt) => {
      const { id } = await adminDb.phoneVerification.create({
        data: { tenantId, phone: uniquePhone(), codeHash: "x", expiresAt },
      });
      return () => adminDb.phoneVerification.findUnique({ where: { id } });
    },
  ],
  [
    "a visita que um código abriu",
    NOW,
    async (sessionExpiresAt) => {
      const { id } = await adminDb.phoneVerification.create({
        data: {
          tenantId,
          phone: uniquePhone(),
          codeHash: "x",
          expiresAt: subDays(NOW, 20),
          consumedAt: subDays(NOW, 20),
          sessionTokenHash: randomUUID(),
          sessionExpiresAt,
        },
      });
      return () => adminDb.phoneVerification.findUnique({ where: { id } });
    },
  ],
  [
    "a chave de um pedido",
    NOW,
    async (expiresAt) => {
      const key = randomUUID();
      const id = { tenantId, scope: "teste", key };
      await adminDb.idempotencyKey.create({ data: { ...id, requestHash: "x", expiresAt } });
      return () => adminDb.idempotencyKey.findUnique({ where: { tenantId_scope_key: id } });
    },
  ],
  [
    "um evento concluído",
    EVENT_LIMIT,
    async (processedAt) => {
      const { id } = await createEvent({ status: "done", processedAt });
      return () => readEvent(id);
    },
  ],
  [
    "um evento que a equipe dispensou",
    EVENT_LIMIT,
    async (dismissedAt) => {
      const { id } = await createEvent({ status: "dead", dismissedAt });
      return () => readEvent(id);
    },
  ],
];

describe("passou do prazo", () => {
  it.each(EXPIRING)("%s: some depois dele, e antes não", async (_, limit, create) => {
    const expired = await create(subMinutes(limit, 1));
    const kept = await create(addMinutes(limit, 1));
    const before = await kept();
    expect(before).not.toBeNull();
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await expired()).toBeNull();
    expect(await kept()).toEqual(before);
  });

  it.each(["pending", "processing", "dead"] as const)(
    "um evento %s fica, por mais antigo que seja",
    async (status) => {
      const { id } = await createEvent({ status, processedAt: subDays(NOW, 900) });
      await cleanUpBusiness(tenantId, { now: NOW });
      expect(await readEvent(id)).toMatchObject({ status });
      // E nem um erro na conta do prazo o apagaria: o banco não deixa.
      const { count } = await withTenant(tenantId, (db) =>
        db.outboxEvent.deleteMany({ where: { id } }),
      );
      expect(count).toBe(0);
    },
  );

  it("vale o prazo de cada negócio", async () => {
    const longer = await createOpenBusiness();
    const expired = { requestHash: "x", expiresAt: subMinutes(NOW, 1) };
    await adminDb.idempotencyKey.create({
      data: { tenantId: longer.tenantId, scope: "teste", key: "dele", ...expired },
    });
    const { id } = await createMessage(subDays(NOW, 60));
    await adminDb.tenantSettings.update({
      where: { tenantId },
      data: { messageRetentionDays: 90 },
    });
    const bodyOf = async () => (await adminDb.message.findUniqueOrThrow({ where: { id } })).body;
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await bodyOf()).toBe("Oi");
    // O que é do outro só some quando a vez dele chegar.
    const theirs = { where: { tenantId: longer.tenantId } };
    expect(await adminDb.idempotencyKey.count(theirs)).toBe(1);
    await adminDb.tenantSettings.update({
      where: { tenantId },
      data: { messageRetentionDays: 59 },
    });
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await bodyOf()).toBeNull();
  });

  it("uma resposta parada na fila além do prazo não sai mais", async () => {
    const { id: conversationId } = await createConversation(subDays(NOW, 31));
    const { id } = await adminDb.message.create({
      data: {
        tenantId,
        conversationId,
        direction: "outbound",
        status: "queued",
        authorType: "user",
        body: "Já pode vir",
        createdAt: subDays(NOW, 31),
      },
    });
    await adminDb.outboxEvent.create({
      data: {
        id,
        tenantId,
        type: "message.queued",
        payload: { messageId: id },
        dedupeKey: `message.queued:${id}`,
        availableAt: subDays(NOW, 31),
      },
    });
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await processEvents(tenantId, NOW)).toEqual([]);
    expect(await readEvent(id)).toMatchObject({ status: "done" });
  });
});

describe("a limpeza", () => {
  const expiredKeys = (count: number) => adminDb.$executeRaw`
    INSERT INTO idempotency_keys (tenant_id, scope, key, request_hash, expires_at)
    SELECT ${tenantId}::uuid, 'teste', 'vencida:' || n, 'x', ${subMinutes(NOW, 1)}::timestamptz
    FROM generate_series(1, ${count}::int) AS n`;
  const keysLeft = () => adminDb.idempotencyKey.count({ where: { tenantId } });

  it("continua até acabar, mesmo que não caiba em uma vez", async () => {
    await expiredKeys(1_001);
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await keysLeft()).toBe(0);
  });

  it("não espera por quem está usando uma linha: ela fica para a próxima volta", async () => {
    const [inUse, free] = [
      await createMessage(subDays(NOW, 40)),
      await createMessage(subDays(NOW, 40)),
    ];
    const textless = () =>
      adminDb.message.findMany({ where: { tenantId, body: null }, select: { id: true } });
    await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM messages WHERE id = ${inUse.id}::uuid FOR UPDATE`;
      await cleanUpBusiness(tenantId, { now: NOW });
      expect(await textless()).toEqual([{ id: free.id }]);
    });
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await textless()).toHaveLength(2);
  });

  it("em dois processos ao mesmo tempo, cada coisa é apagada uma vez", async () => {
    await expiredKeys(700);
    for (let index = 0; index < 5; index++) {
      await createCustomer(tenantId, { updatedAt: subDays(NOW, 400) });
    }
    await Promise.all([1, 2].map(() => cleanUpBusiness(tenantId, { now: NOW })));
    expect(await keysLeft()).toBe(0);
    const erased = { tenantId, action: "anonymized" };
    expect(await adminDb.auditLog.count({ where: erased })).toBe(5);
  });

  it("para logo quando o processo está encerrando", async () => {
    await expiredKeys(1);
    const { id } = await createCustomer(tenantId, { updatedAt: subDays(NOW, 400) });
    await cleanUpBusiness(tenantId, { now: NOW, signal: AbortSignal.abort() });
    expect(await keysLeft()).toBe(1);
    expect(await adminDb.customer.findUnique({ where: { id } })).toMatchObject({ name: "Cliente" });
  });
});

describe("quem não volta", () => {
  const createForgotten = () => createCustomer(tenantId, { updatedAt: subDays(NOW, 400) });
  const isErased = async (id: string) =>
    (await adminDb.customer.findUniqueOrThrow({ where: { id } })).anonymizedAt !== null;

  const finishedVisit = (customerId: string, endsAt: Date) => ({
    ...appointmentData(business, { startsAt: subMinutes(endsAt, 30), status: "completed" }),
    customerId,
  });

  const SIGNS: [what: string, leave: (customerId: string, at: Date) => Promise<unknown>][] = [
    [
      "o último horário",
      (customerId, at) => adminDb.appointment.create({ data: finishedVisit(customerId, at) }),
    ],
    ["a última mensagem", (customerId, at) => createConversation(at, customerId)],
    [
      "a última espera",
      (customerId, at) =>
        adminDb.waitlistEntry.create({
          data: {
            tenantId,
            customerId,
            serviceId: business.service.id,
            status: "expired",
            earliestAt: subMinutes(at, 60),
            latestAt: at,
          },
        }),
    ],
    [
      "a última mudança no cadastro",
      (id, updatedAt) => adminDb.customer.update({ where: { id }, data: { updatedAt } }),
    ],
  ];

  it.each(SIGNS)("conta de quando foi %s", async (_, leave) => {
    const [gone, here] = [await createForgotten(), await createForgotten()];
    await leave(gone.id, subMinutes(CUSTOMER_LIMIT, 1));
    // Meia hora depois, para que os dois horários não se cruzem na agenda.
    await leave(here.id, addMinutes(CUSTOMER_LIMIT, 30));
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await isErased(gone.id)).toBe(true);
    expect(await isErased(here.id)).toBe(false);
  });

  it("fica registrado que foi pelo prazo", async () => {
    const { id } = await createForgotten();
    await cleanUpBusiness(tenantId, { now: NOW });
    expect(await adminDb.auditLog.findMany({ where: { tenantId, entityId: id } })).toMatchObject([
      { action: "anonymized", actorType: "system", actorId: null, after: { reason: "inactive" } },
    ]);
  });

  it("leva todos na mesma volta: o prazo pode ter diminuído, e o formulário promete a próxima hora", async () => {
    const updatedAt = subDays(NOW, 400);
    const many = Array.from({ length: 101 }, () => ({ tenantId, phone: uniquePhone(), updatedAt }));
    await adminDb.customer.createMany({ data: many });
    await cleanUpBusiness(tenantId, { now: NOW });
    const kept = await adminDb.customer.findMany({ where: { tenantId, anonymizedAt: null } });
    expect(kept.map(({ id }) => id)).toEqual([business.customer.id]);
  });

  it("voltou enquanto a limpeza esperava: o cadastro fica", async () => {
    const { id } = await createForgotten();
    const { cleaning } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM customers WHERE id = ${id}::uuid FOR UPDATE`;
      const cleaning = cleanUpBusiness(tenantId, { now: NOW });
      await untilBlocking(tx);
      await tx.appointment.create({ data: finishedVisit(id, NOW) });
      return { cleaning };
    });
    await cleaning;
    expect(await isErased(id)).toBe(false);
  });
});

describe("os prazos do negócio", () => {
  const save = async (body: unknown, role: "owner" | "admin" = "owner") =>
    call(savePeriods, "PATCH", { cookie: await signIn(tenantId, { role }), body });
  const stored = () =>
    adminDb.tenantSettings.findUniqueOrThrow({
      where: { tenantId },
      select: { messageRetentionDays: true, inactiveCustomerRetentionDays: true },
    });

  it("o dono muda um sem mexer no outro, e fica registrado", async () => {
    const saved = await save({ messageRetentionDays: 365 });
    const after = { messageRetentionDays: 365, inactiveCustomerRetentionDays: 90 };
    expect(saved).toMatchObject({ status: 200, body: { periods: after } });
    expect(await stored()).toEqual(after);
    expect(
      await adminDb.auditLog.findMany({ where: { tenantId, action: "retention_changed" } }),
    ).toMatchObject([{ actorType: "user", before: { messageRetentionDays: 30 }, after }]);
  });

  it.each([
    [{ messageRetentionDays: 29 }, "messageRetentionDays"],
    [{ inactiveCustomerRetentionDays: 89 }, "inactiveCustomerRetentionDays"],
    [{ inactiveCustomerRetentionDays: 3_651 }, "inactiveCustomerRetentionDays"],
  ])("recusa %o", async (body, field) => {
    const before = await stored();
    const refused = await save(body);
    expect(refused.status).toBe(422);
    expect(Object.keys(refused.body.error.fields)).toEqual([field]);
    expect(await stored()).toEqual(before);
  });

  it("quem não é dono não muda", async () => {
    expect((await save({ messageRetentionDays: 365 }, "admin")).status).toBe(403);
    expect(await stored()).toMatchObject({ messageRetentionDays: 30 });
  });
});
