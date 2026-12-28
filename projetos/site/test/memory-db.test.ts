import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryDb } from "./bundle.ts";
import { MONDAY, stoppedAt } from "./clock.ts";

const at = (hour: number) => new Date(MONDAY.getTime() + hour * 3_600_000);

function openDb() {
  const db = new MemoryDb(stoppedAt(MONDAY));
  const { id: tenantId } = db.insert("tenant", { name: "Loja" }) as { id: string };
  const [ana, bia] = ["Ana", "Bia"].map(
    (name) => db.insert("professional", { tenantId, name }).id as string,
  );
  assert.ok(ana && bia);
  return { db, tenantId, ana, bia };
}

const visit = (tenantId: string, professionalId: string, from: number, until: number) => ({
  ...{ tenantId, professionalId, customerId: "c", serviceId: "s", status: "confirmed" as const },
  ...{ startsAt: at(from), endsAt: at(until), blockedFrom: at(from), blockedUntil: at(until) },
  ...{ source: "whatsapp" as const, priceCents: 1_00 },
});

void test("filtra como o Prisma: nulo não passa em comparação, e undefined não filtra", async () => {
  const { db, tenantId } = openDb();
  await db.transaction(async (tx) => {
    const message = { tenantId, conversationId: "x", direction: "outbound" as const };
    const sent = { ...message, status: "sent" as const, authorType: "system" as const };
    await tx.message.createMany({
      data: [
        { ...sent, body: "a", sentAt: at(1) },
        { ...sent, body: "b", sentAt: at(2) },
        { ...sent, body: "c" },
      ],
    });
    const bodies = async (where: object) =>
      (await tx.message.findMany({ where, orderBy: { body: "asc" } })).map(({ body }) => body);
    assert.deepEqual(await bodies({ sentAt: { lte: at(1) } }), ["a"]);
    assert.deepEqual(await bodies({ sentAt: { not: null } }), ["a", "b"]);
    assert.deepEqual(await bodies({ sentAt: { not: at(1) } }), ["b"]);
    assert.deepEqual(await bodies({ sentAt: null }), ["c"]);
    assert.deepEqual(await bodies({ sentAt: undefined }), ["a", "b", "c"]);
    assert.deepEqual(await bodies({ OR: [{ body: "a" }, { body: { in: ["c"] } }] }), ["a", "c"]);
    assert.equal(await tx.message.count({ where: { body: { notIn: ["a"] } } }), 2);
    const last = await tx.message.findFirst({
      orderBy: { sentAt: "desc" },
      where: { NOT: undefined },
    });
    assert.equal(last?.body, "b");
  });
});

void test("segue as relações para filtrar, ordenar e escolher campos", async () => {
  const { db, tenantId, ana, bia } = openDb();
  await db.transaction(async (tx) => {
    const service = { tenantId, name: "Corte", durationMinutes: 30, priceCents: 1 };
    const { id: serviceId } = await tx.service.create({ data: service });
    await tx.service.create({ data: { ...service, name: "Sem ninguém" } });
    const links = [bia, ana].map((professionalId) => ({ tenantId, professionalId, serviceId }));
    await tx.professionalService.createMany({ data: links });
    const found = await tx.service.findMany({
      where: { professionals: { some: { professional: { active: true } } } },
      select: {
        name: true,
        professionals: {
          orderBy: { professional: { name: "asc" } },
          select: { professional: { select: { name: true } } },
        },
      },
    });
    assert.deepEqual(found, [
      {
        name: "Corte",
        professionals: [{ professional: { name: "Ana" } }, { professional: { name: "Bia" } }],
      },
    ]);
  });
});

void test("uma transação que falha não deixa rastro, e as outras esperam por ela", async () => {
  const { db, tenantId } = openDb();
  const create = (name: string, fails: boolean) =>
    db.transaction(async (tx) => {
      await tx.customer.create({ data: { tenantId, name } });
      await new Promise((resolve) => setTimeout(resolve, fails ? 5 : 0));
      if (fails) throw new Error("desfaz");
    });
  const results = await Promise.allSettled([create("some", true), create("fica", false)]);
  assert.deepEqual(
    results.map(({ status }) => status),
    ["rejected", "fulfilled"],
  );
  assert.deepEqual(
    db.rows("customer").map(({ name }) => name),
    ["fica"],
  );
});

void test("recusa dois atendimentos na mesma hora com a mesma pessoa, como o Postgres", async () => {
  const { db, tenantId, ana, bia } = openDb();
  await db.transaction(async (tx) => {
    const { id } = await tx.appointment.create({ data: visit(tenantId, ana, 1, 2) });
    await tx.appointment.create({ data: visit(tenantId, bia, 1, 2) });
    // Um começa quando o outro acaba.
    await tx.appointment.create({ data: visit(tenantId, ana, 2, 3) });
    await assert.rejects(tx.appointment.create({ data: visit(tenantId, ana, 1.5, 2.5) }), {
      originalCode: "23P01",
    });
    const where = { tenantId_id: { tenantId, id } };
    await tx.appointment.update({ where, data: { status: "cancelled" } });
    await tx.appointment.create({ data: visit(tenantId, ana, 1, 2) });
    await assert.rejects(tx.appointment.update({ where, data: { status: "confirmed" } }), {
      originalCode: "23P01",
    });
  });
});

void test("a chave repetida é recusada, ou pulada quando se pede", async () => {
  const { db, tenantId } = openDb();
  await db.transaction(async (tx) => {
    const key = { tenantId, scope: "whatsapp.book", key: "m1", requestHash: "h", expiresAt: at(1) };
    await tx.idempotencyKey.create({ data: key });
    await assert.rejects(tx.idempotencyKey.create({ data: key }), { originalCode: "23505" });
    const { count } = await tx.idempotencyKey.createMany({ data: key, skipDuplicates: true });
    assert.equal(count, 0);
  });
});

void test("consulta que o produto passe a fazer e a demonstração não conheça é erro", async () => {
  const { db } = openDb();
  await assert.rejects(
    db.transaction((tx) => tx.$queryRaw`SELECT 1 FROM memberships`),
    /não conhece esta consulta/,
  );
  await assert.rejects(
    db.transaction((tx) => tx.professional.findMany({ where: { name: { contains: "A" } } })),
    /não conhece o filtro "contains"/,
  );
});
