import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { withTenant } from "@/server/platform/db";
import { postgresErrorCode } from "@/server/platform/db/errors";
import { expectDatabaseError, PG } from "../support/database-errors";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createBusiness,
  type BusinessFixture,
} from "../support/fixtures";
import { untilBlocking } from "../support/locks";

const THREE_PM = new Date("2027-03-01T18:00:00Z");

let business: BusinessFixture;
beforeEach(async () => {
  business = await createBusiness();
});

const book = (options: Partial<Parameters<typeof appointmentData>[1]> = {}) =>
  withTenant(business.tenantId, (db) =>
    db.appointment.create({ data: appointmentData(business, { startsAt: THREE_PM, ...options }) }),
  );

/** Abre todas as transações antes, para que a única disputa seja a da inserção. */
function bookAtOnce(count: number, startsAt: Date) {
  let ready = 0;
  let start = () => {};
  const everyoneReady = new Promise<void>((resolve) => (start = resolve));
  const attempt = () =>
    withTenant(business.tenantId, async (db) => {
      if (++ready === count) start();
      await everyoneReady;
      return db.appointment.create({ data: appointmentData(business, { startsAt }) });
    });
  return Promise.allSettled(Array.from({ length: count }, attempt));
}

const countAppointments = () =>
  adminDb.appointment.count({ where: { tenantId: business.tenantId } });

describe("anti-conflito da agenda", () => {
  it("dez pedidos simultâneos para o mesmo horário: exatamente um vence", async () => {
    const rounds = 10;
    const refusals = new Set<string | undefined>();
    for (let round = 0; round < rounds; round++) {
      const results = await bookAtOnce(10, addMinutes(THREE_PM, round * 60));
      const losers = results.filter((result) => result.status === "rejected");
      expect(losers).toHaveLength(9);
      for (const { reason } of losers) refusals.add(postgresErrorCode(reason));
    }
    expect(refusals).toEqual(new Set([PG.exclusionViolation]));
    expect(await countAppointments()).toBe(rounds);
  });

  it("grava uma por vez na mesma agenda, sem prender a dos outros", async () => {
    // Sem esta fila, duas inserções simultâneas podem esperar uma pela outra: o Postgres
    // desfaz uma por deadlock (40P01), depois de um segundo, em vez de acusar o conflito.
    const colleague = await adminDb.professional.create({
      data: { tenantId: business.tenantId, name: "Colega" },
    });
    const finished: string[] = [];
    let sameAgenda: Promise<unknown> | undefined;

    await withTenant(business.tenantId, async (db) => {
      await db.appointment.create({ data: appointmentData(business, { startsAt: THREE_PM }) });
      // Daqui em diante, tudo acontece com a transação de fora ainda aberta.
      sameAgenda = book({ startsAt: addMinutes(THREE_PM, 60) }).then(() =>
        finished.push("mesma agenda"),
      );
      for (let turn = 0; turn < 5; turn++) {
        await book({ professionalId: colleague.id, startsAt: addMinutes(THREE_PM, turn * 60) });
      }
      finished.push("agenda do colega");
    });
    await sameAgenda;
    expect(finished).toEqual(["agenda do colega", "mesma agenda"]);
  });

  it("trava várias agendas sempre na mesma ordem, seja qual for a do pedido", async () => {
    const [first, last] = [randomUUID(), randomUUID()].sort();
    let other: Promise<unknown> | undefined;
    await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT app.lock_agenda(${first}::uuid)`;
      other = withTenant(
        business.tenantId,
        (db) => db.$executeRaw`SELECT app.lock_agendas(ARRAY[${last}, ${first}]::uuid[])`,
      );
      await untilBlocking(tx);
      // Se quem espera já tivesse a segunda, aqui haveria um impasse.
      await tx.$executeRaw`SELECT app.lock_agenda(${last}::uuid)`;
    });
    await other;
  });

  it.each([
    { caso: "começa no meio do outro", startsAt: addMinutes(THREE_PM, 15) },
    { caso: "termina no meio do outro", startsAt: addMinutes(THREE_PM, -15) },
    { caso: "engloba o outro", startsAt: addMinutes(THREE_PM, -15), minutes: 60 },
    { caso: "cabe dentro do outro", startsAt: addMinutes(THREE_PM, 10), minutes: 5 },
  ])("recusa quem $caso", async ({ startsAt, minutes }) => {
    await book();
    await expectDatabaseError(book({ startsAt, minutes }), PG.exclusionViolation);
  });

  it("aceita um logo depois do outro", async () => {
    await book();
    await book({ startsAt: addMinutes(THREE_PM, 30) });
    await book({ startsAt: addMinutes(THREE_PM, -30) });
    expect(await countAppointments()).toBe(3);
  });

  it("conta o intervalo antes e depois do serviço", async () => {
    await book({ bufferAfter: 10 });
    const next = { bufferBefore: 5 };
    await expectDatabaseError(
      book({ ...next, startsAt: addMinutes(THREE_PM, 44) }),
      PG.exclusionViolation,
    );
    await book({ ...next, startsAt: addMinutes(THREE_PM, 45) });
  });

  it("profissionais diferentes atendem ao mesmo tempo", async () => {
    const other = await adminDb.professional.create({
      data: { tenantId: business.tenantId, name: "Outra pessoa" },
    });
    await book();
    await book({ professionalId: other.id });
    expect(await countAppointments()).toBe(2);
  });

  it.each(["pending_confirmation", "confirmed", "completed"] as const)(
    "%s ocupa o horário",
    async (status) => {
      await book({ status });
      await expectDatabaseError(book(), PG.exclusionViolation);
    },
  );

  it.each(["cancelled", "no_show", "rescheduled"] as const)(
    "%s libera o horário",
    async (status) => {
      await book({ status });
      await book();
      expect(await countAppointments()).toBe(2);
    },
  );

  it("não deixa reativar um cancelado cujo horário já foi ocupado", async () => {
    const cancelled = await book({ status: "cancelled" });
    await book();
    const reactivate = withTenant(business.tenantId, (db) =>
      db.appointment.update({ where: { id: cancelled.id }, data: { status: "confirmed" } }),
    );
    await expectDatabaseError(reactivate, PG.exclusionViolation);
  });

  it("remarca para um horário que cruza o antigo, na mesma transação", async () => {
    const old = await book();
    await withTenant(business.tenantId, async (db) => {
      await db.appointment.update({ where: { id: old.id }, data: { status: "rescheduled" } });
      await db.appointment.create({
        data: {
          ...appointmentData(business, { startsAt: addMinutes(THREE_PM, 15) }),
          rescheduledFromId: old.id,
        },
      });
    });
    expect(await countAppointments()).toBe(2);
  });

  it("se a remarcação falha, o horário antigo continua de pé", async () => {
    const old = await book();
    await book({ startsAt: addMinutes(THREE_PM, 60) });

    const reschedule = withTenant(business.tenantId, async (db) => {
      await db.appointment.update({ where: { id: old.id }, data: { status: "rescheduled" } });
      await db.appointment.create({
        data: appointmentData(business, { startsAt: addMinutes(THREE_PM, 60) }),
      });
    });
    await expectDatabaseError(reschedule, PG.exclusionViolation);

    const { status } = await adminDb.appointment.findUniqueOrThrow({ where: { id: old.id } });
    expect(status).toBe("confirmed");
  });
});
