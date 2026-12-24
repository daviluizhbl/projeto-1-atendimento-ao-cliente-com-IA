import { beforeEach, describe, expect, it } from "vitest";
import { withTenant } from "@/server/platform/db";
import { expectDatabaseError, PG, postgresCode } from "../support/database-errors";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createBusiness,
  type BusinessFixture,
} from "../support/fixtures";

const THREE_PM = new Date("2027-03-01T18:00:00Z");

let business: BusinessFixture;
beforeEach(async () => {
  business = await createBusiness();
});

const book = (options: Partial<Parameters<typeof appointmentData>[1]> = {}) =>
  withTenant(business.tenantId, (db) =>
    db.appointment.create({ data: appointmentData(business, { startsAt: THREE_PM, ...options }) }),
  );

const countAppointments = () =>
  adminDb.appointment.count({ where: { tenantId: business.tenantId } });

describe("anti-conflito da agenda", () => {
  it("dez pedidos simultâneos para o mesmo horário: exatamente um vence", async () => {
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => book()));

    const losers = results.filter((result) => result.status === "rejected");
    expect(losers).toHaveLength(9);
    expect(new Set(losers.map(({ reason }) => postgresCode(reason)))).toEqual(
      new Set([PG.exclusionViolation]),
    );
    expect(await countAppointments()).toBe(1);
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
