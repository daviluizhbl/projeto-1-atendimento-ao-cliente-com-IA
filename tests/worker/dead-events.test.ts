import { expect, it } from "vitest";
import { listDeadEvents, retryDeadEvents } from "../../scripts/dead-events";
import { adminDb, createOpenBusiness } from "../support/fixtures";

// Aqui, e não com os outros comandos da plataforma, porque mexe nos eventos de todos os negócios.

it("devolver tudo à fila alcança todos os negócios, menos o que alguém deixou para lá", async () => {
  await adminDb.outboxEvent.deleteMany();
  const businesses = [await createOpenBusiness(), await createOpenBusiness()];
  for (const { tenantId } of businesses) {
    const dead = { tenantId, type: "agenda.released", payload: {}, status: "dead" as const };
    await adminDb.outboxEvent.createMany({
      data: [
        { ...dead, attempts: 12, dedupeKey: "parado" },
        { ...dead, attempts: 12, dedupeKey: "deixado para lá", dismissedAt: new Date() },
        { ...dead, status: "done", dedupeKey: "concluído" },
      ],
    });
  }

  expect(await retryDeadEvents(adminDb)).toBe(2);
  const waiting = { status: "pending" as const, attempts: 0, dedupeKey: "parado" };
  expect(await adminDb.outboxEvent.count({ where: waiting })).toBe(2);
  expect(await adminDb.outboxEvent.count({ where: { status: "dead" } })).toBe(2);
  expect(await listDeadEvents(adminDb)).toEqual([]);
});
