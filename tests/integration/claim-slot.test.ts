import { expect, it } from "vitest";
import { claimSlot } from "@/server/modules/scheduling/claim-slot";
import { SlotUnavailableError } from "@/server/modules/scheduling/errors";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import type { SlotWish } from "@/server/modules/scheduling/search-openings";
import { postgresErrorCode } from "@/server/platform/db/errors";
import { PG } from "../support/database-errors";
import { expectDeadlock } from "../support/deadlocks";
import { adminDb, appointmentData, createOpenBusiness } from "../support/fixtures";
import { untilBlocking, untilQueuedFor } from "../support/locks";
import {
  allowed,
  at,
  bookFor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
  storedEvents,
} from "../support/scheduling";

/** Afirma a recusa com alternativas e devolve o código do Postgres por trás dela. */
async function refusalOf(operation: Promise<unknown> | undefined): Promise<string | undefined> {
  const error = await operation?.then(
    () => "a operação foi aceita",
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(SlotUnavailableError);
  const { alternatives, cause } = error as SlotUnavailableError;
  expect(alternatives.length).toBeGreaterThan(0);
  return postgresErrorCode(cause);
}

/** Dois profissionais, na ordem em que o app trava as agendas deles. */
async function createPair() {
  const business = await createOpenBusiness({ professionals: 2 });
  const [first = "", last = ""] = business.team.map(({ id }) => id).sort();
  return { business, tenantId: business.tenantId, first, last };
}

it("a constraint pega quem gravou sem reler a agenda, e a resposta traz alternativas", async () => {
  const business = await createOpenBusiness();
  const { tenantId, service } = business;
  await bookFor(business);

  const startsAt = at("10:00");
  const wish: SlotWish = {
    serviceId: service.id,
    professionalId: null,
    startsAt,
    bookedBy: "customer",
  };
  const careless = claimSlot(tenantId, wish, NOW, (db) =>
    db.appointment.create({ data: appointmentData(business, { startsAt }) }),
  );
  expect(await refusalOf(careless)).toBe(PG.exclusionViolation);
  expect(await storedAppointments(tenantId)).toHaveLength(1);
});

it("em um impasse entre duas transações, a desfeita não deixa rastro e tenta de novo", async () => {
  expectDeadlock();
  const { business, tenantId, first, last } = await createPair();

  let booking: ReturnType<typeof bookFor> | undefined;
  await adminDb.$transaction(async (tx) => {
    // Assim quem descobre o impasse é quem está marcando, um segundo depois de parar.
    await tx.$executeRaw`SET LOCAL deadlock_timeout = '10s'`;
    // Na ordem contrária à do app, que ninguém deveria usar.
    await tx.$executeRaw`SELECT app.lock_agenda(${last}::uuid)`;
    booking = bookFor(business);
    booking.catch(() => undefined);
    await untilBlocking(tx);
    // Só passa daqui quando o banco desfaz a outra, que já tinha esta.
    await tx.$executeRaw`SELECT app.lock_agenda(${first}::uuid)`;
  });

  const { id } = (await booking) ?? {};
  expect(await storedAppointments(tenantId)).toMatchObject([{ id }]);
  // Os dois lembretes de um agendamento só.
  const type = "reminder.due";
  expect(await storedEvents(tenantId)).toMatchObject([{ type }, { type }]);
});

it("quem quer um horário que está sendo liberado espera a remarcação e fica com ele", async () => {
  const { business, tenantId, first, last } = await createPair();
  const { id: appointmentId } = await bookFor(business, { professionalId: first });

  let moving: Promise<unknown> | undefined;
  let booking: ReturnType<typeof bookFor> | undefined;
  await adminDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT app.lock_agenda(${last}::uuid)`;
    moving = rescheduleAppointment(
      {
        tenantId,
        appointmentId,
        actor: staffActor(),
        source: "panel",
        startsAt: at("10:00"),
        professionalId: last,
        authorize: allowed,
      },
      newRequest(),
      NOW,
    );
    // Ela já segura a agenda de onde o horário sai e parou na de destino.
    await untilBlocking(tx);
    booking = bookFor(business, { professionalId: first });
    booking.catch(() => undefined);
    await untilQueuedFor(first);
  });

  await moving;
  expect(await booking).toMatchObject({ startsAt: at("10:00"), professional: { id: first } });
});
