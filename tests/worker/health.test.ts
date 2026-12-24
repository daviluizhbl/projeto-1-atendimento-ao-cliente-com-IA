import { beforeEach, expect, it } from "vitest";
import { GET } from "@/app/health/route";
import { addMinutes, adminDb, createBusiness } from "../support/fixtures";

// Aqui, e não com as outras rotas, porque a checagem olha os eventos do banco inteiro.
beforeEach(() => adminDb.outboxEvent.deleteMany());

async function health(): Promise<{ httpStatus: number; body: unknown }> {
  const response = await GET(new Request("http://localhost:3000/health"));
  return { httpStatus: response.status, body: await response.json() };
}

async function createEvent(
  minutesLate: number,
  status: "pending" | "processing" | "done" | "dead",
) {
  const { tenantId } = await createBusiness();
  const availableAt = addMinutes(new Date(), -minutesLate);
  await adminDb.outboxEvent.create({
    data: { tenantId, type: "teste", payload: {}, dedupeKey: "teste", status, availableAt },
  });
}

const ALL_GOOD = { database: "ok", redis: "ok", queue: "ok" };

it("responde ok com banco, Redis e fila de pé", async () => {
  // Marcado para depois, recém-vencido e já encerrado: nada disso é atraso.
  await createEvent(-60, "pending");
  await createEvent(0.5, "pending");
  await createEvent(600, "done");
  await createEvent(600, "dead");
  expect(await health()).toEqual({ httpStatus: 200, body: { status: "ok", checks: ALL_GOOD } });
});

it.each(["pending", "processing"] as const)(
  "evento %s parado há mais de um minuto: degradado, mas 200, porque o painel funciona",
  async (status) => {
    await createEvent(2, status);
    expect(await health()).toEqual({
      httpStatus: 200,
      body: { status: "degraded", checks: { ...ALL_GOOD, queue: "down" } },
    });
  },
);
