import { randomUUID } from "node:crypto";
import { addDays, subDays } from "date-fns";
import { describe, expect, it, vi } from "vitest";
import { cleanUp } from "@/server/modules/privacy/clean-up";
import { withSystem } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { startWorker } from "@/worker/start-worker";
import { expectDatabaseError, PG } from "../support/database-errors";
import { adminDb, createBusiness, createMember } from "../support/fixtures";
import { untilBlocking } from "../support/locks";

// Aqui, e não com os outros testes, porque a limpeza passa por todos os negócios e logins. O que
// cada negócio perde está em tests/integration/retention.test.ts.

const now = new Date();
const YESTERDAY = subDays(now, 1);
const TOMORROW = addDays(now, 1);
const LONG_AGO = subDays(now, 31);
const RECENTLY = subDays(now, 29);

const createLogin = (createdAt = LONG_AGO) =>
  adminDb.user.create({
    data: {
      email: `pessoa-${randomUUID()}@exemplo.test`,
      name: "Pessoa",
      passwordHash: "não importa",
      createdAt,
    },
  });

interface Invite {
  email?: string;
  expiresAt?: Date;
  acceptedAt?: Date;
  revokedAt?: Date;
}

async function createInvite(invite: Invite = {}) {
  const { tenantId } = await createBusiness();
  const email = `convite-${randomUUID()}@exemplo.test`;
  const data = { tenantId, email, role: "staff" as const, expiresAt: TOMORROW, ...invite };
  return (await adminDb.memberInvite.create({ data })).id;
}

const createReset = (userId: string, data: { expiresAt: Date; usedAt?: Date }) =>
  adminDb.passwordReset.create({ data: { userId, tokenHash: randomUUID(), ...data } });

const expiredKeyOf = async (tenantId: string) => {
  const id = { tenantId, scope: "teste", key: randomUUID() };
  const data = { ...id, requestHash: "x", expiresAt: YESTERDAY };
  await adminDb.idempotencyKey.create({ data });
  return () => adminDb.idempotencyKey.count({ where: id });
};

describe("o acesso ao painel", () => {
  it("sessão vencida some, e a que vale continua", async () => {
    const { tenantId } = await createBusiness();
    const { user } = await createMember(tenantId);
    const open = (expiresAt: Date) =>
      adminDb.session.create({
        data: { tenantId, userId: user.id, tokenHash: randomUUID(), expiresAt },
      });
    await open(YESTERDAY);
    const { id } = await open(TOMORROW);
    await cleanUp();
    expect(await adminDb.session.findMany({ where: { userId: user.id } })).toMatchObject([{ id }]);
  });

  it.each([
    ["vencido", { expiresAt: YESTERDAY }, 0],
    ["usado", { expiresAt: TOMORROW, usedAt: YESTERDAY }, 0],
    ["em aberto", { expiresAt: TOMORROW }, 1],
  ])("link de senha %s", async (_, reset, left) => {
    const { user } = await createMember((await createBusiness()).tenantId);
    await createReset(user.id, reset);
    await cleanUp();
    expect(await adminDb.passwordReset.count({ where: { userId: user.id } })).toBe(left);
  });

  it.each<[string, Invite, number]>([
    ["aceito", { acceptedAt: YESTERDAY }, 0],
    ["cancelado", { revokedAt: YESTERDAY }, 0],
    ["vencido há mais de um mês", { expiresAt: LONG_AGO }, 0],
    // Ainda aparece na lista da equipe, para ser reenviado.
    ["vencido há pouco", { expiresAt: RECENTLY }, 1],
    ["em aberto", {}, 1],
  ])("convite %s", async (_, invite, left) => {
    const id = await createInvite(invite);
    await cleanUp();
    expect(await adminDb.memberInvite.count({ where: { id } })).toBe(left);
  });
});

describe("login sem vínculo nenhum", () => {
  const exists = async (id: string) => (await adminDb.user.count({ where: { id } })) === 1;

  it("some", async () => {
    const { id } = await createLogin();
    await cleanUp();
    expect(await exists(id)).toBe(false);
  });

  it.each<[string, (login: { id: string; email: string }) => Promise<unknown>]>([
    [
      "um vínculo, mesmo desativado",
      async ({ id: userId }) => {
        const { tenantId } = await createBusiness();
        const { membership } = await createMember(tenantId, { userId });
        await adminDb.membership.update({
          where: { id: membership.id },
          data: { disabledAt: YESTERDAY },
        });
      },
    ],
    ["um convite em aberto", ({ email }) => createInvite({ email })],
    [
      "um convite que ainda pode ser reenviado",
      ({ email }) => createInvite({ email, expiresAt: RECENTLY }),
    ],
    ["um link de senha em aberto", ({ id }) => createReset(id, { expiresAt: TOMORROW })],
  ])("com %s, fica", async (_, give) => {
    const login = await createLogin();
    await give(login);
    await cleanUp();
    expect(await exists(login.id)).toBe(true);
  });

  it("criado há pouco, fica: o negócio dele ainda pode estar por vir", async () => {
    const { id } = await createLogin(RECENTLY);
    await cleanUp();
    expect(await exists(id)).toBe(true);
  });
});

describe("mesmo que a limpeza erre a conta, o banco não deixa apagar", () => {
  it("login com vínculo ou convite em aberto", async () => {
    const [member, invited, nobody] = [
      await createLogin(),
      await createLogin(),
      await createLogin(),
    ];
    await createMember((await createBusiness()).tenantId, { userId: member.id });
    await createInvite({ email: invited.email });
    const ids = [member, invited, nobody].map(({ id }) => id);
    const { count } = await withSystem((db) => db.user.deleteMany({ where: { id: { in: ids } } }));
    expect(count).toBe(1);
    expect(await adminDb.user.count({ where: { id: nobody.id } })).toBe(0);
  });

  it("login de quem está aceitando um convite neste instante", async () => {
    const { tenantId } = await createBusiness();
    const { id: userId } = await createLogin();
    const { deleting } = await adminDb.$transaction(async (tx) => {
      await tx.membership.create({ data: { tenantId, userId, role: "staff" } });
      const deleting = withSystem((db) => db.user.deleteMany({ where: { id: userId } }));
      // Já com quem trate a recusa: ela pode chegar antes de esta transação terminar aqui.
      const outcome = expectDatabaseError(
        deleting,
        PG.foreignKeyViolation,
        "memberships_user_id_fkey",
      );
      await untilBlocking(tx);
      return { deleting: outcome };
    });
    await deleting;
    expect(await adminDb.membership.count({ where: { tenantId, userId } })).toBe(1);
  });

  it("convite em aberto", async () => {
    const id = await createInvite();
    const { count } = await withSystem((db) => db.memberInvite.deleteMany({ where: { id } }));
    expect(count).toBe(0);
  });
});

it("o problema em um negócio não impede os outros, e o log não diz de quem são os dados", async () => {
  // Sem configurações não há prazo que valha.
  const broken = await createBusiness({ settings: undefined });
  const [first, second] = [await createBusiness(), await createBusiness()];
  const left = [await expiredKeyOf(first.tenantId), await expiredKeyOf(second.tenantId)];
  const log = vi.spyOn(getLogger(), "error").mockImplementation(() => undefined);
  await cleanUp();
  expect(await Promise.all(left.map((count) => count()))).toEqual([0, 0]);
  const lines = log.mock.calls.filter(([line]) => (line as { tenantId?: string }).tenantId);
  expect(lines).toMatchObject([
    [{ tenantId: broken.tenantId, err: expect.any(Error) }, "a limpeza do que venceu falhou"],
  ]);
  log.mockRestore();
  await adminDb.tenant.delete({ where: { id: broken.tenantId } });
});

it("o worker limpa ao subir, e de novo a cada volta", async () => {
  const { tenantId } = await createBusiness();
  const waitUntilGone = (count: () => Promise<number>) =>
    vi.waitFor(async () => expect(await count()).toBe(0), { timeout: 10_000, interval: 50 });
  const before = await expiredKeyOf(tenantId);
  const worker = startWorker({ sweepMs: 50, cleanUpMs: 100 });
  try {
    await waitUntilGone(before);
    await waitUntilGone(await expiredKeyOf(tenantId));
  } finally {
    await worker.stop();
  }
});
