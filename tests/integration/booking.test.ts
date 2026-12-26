import { describe, expect, it } from "vitest";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { bookAppointment } from "@/server/modules/scheduling/book";
import {
  AppointmentNotActiveError,
  SameSlotError,
  SlotUnavailableError,
  TooLateToChangeError,
} from "@/server/modules/scheduling/errors";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { searchOpenings } from "@/server/modules/scheduling/search-openings";
import { ServiceUnavailableError } from "@/server/modules/catalog/service-offer";
import { IdempotencyKeyReusedError } from "@/server/platform/idempotency";
import { NotFoundError } from "@/server/platform/errors";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createOpenBusiness,
  uniquePhone,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { untilBlocking } from "../support/locks";
import {
  allowed,
  at,
  bookFor,
  bookingFor,
  customerActor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
  storedEvents,
  THURSDAY,
} from "../support/scheduling";

const failure = (operation: Promise<unknown>) =>
  operation.then(
    () => "a operação foi aceita",
    (error: unknown) => error,
  );

/** Afirma a recusa e devolve as horas oferecidas no lugar. */
async function alternativesTo(operation: Promise<unknown>): Promise<string[]> {
  const error = await failure(operation);
  expect(error).toBeInstanceOf(SlotUnavailableError);
  return (error as SlotUnavailableError).alternatives.map(({ startsAt }) => startsAt.toISOString());
}

const isoAt = (...clocks: string[]) => clocks.map((clock) => at(clock).toISOString());

describe("agendar", () => {
  it("grava o horário com o preço do momento, os intervalos e quem marcou", async () => {
    const business = await createOpenBusiness({
      service: { bufferBeforeMinutes: 5, bufferAfterMinutes: 10 },
    });
    const { tenantId, professional, service, customer } = business;
    const booked = await bookFor(business);

    expect(booked).toEqual({
      id: expect.any(String),
      status: "confirmed",
      startsAt: at("10:00"),
      endsAt: at("10:30"),
      priceCents: 50_00,
      service: { id: service.id, name: "Corte" },
      professional: { id: professional.id, name: "Rita" },
    });
    const [stored] = await storedAppointments(tenantId);
    expect(stored).toMatchObject({
      customerId: customer.id,
      source: "public_page",
      blockedFrom: at("09:55"),
      blockedUntil: at("10:40"),
    });
    const audit = await adminDb.auditLog.findMany({ where: { tenantId } });
    expect(audit).toMatchObject([
      { entityId: booked.id, action: "booked", actorType: "customer", actorId: customer.id },
    ]);
  });

  it("não grava nome nem telefone em auditoria, outbox ou chave de idempotência", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const phone = uniquePhone();
    await bookFor(business, { customer: { name: "Ana Beatriz", phone } });
    const traces = JSON.stringify([
      await adminDb.auditLog.findMany({ where: { tenantId } }),
      await storedEvents(tenantId),
      await adminDb.idempotencyKey.findMany({ where: { tenantId } }),
    ]);
    expect(traces).toContain("booked");
    expect(traces).not.toMatch(/Ana Beatriz/);
    expect(traces).not.toContain(phone.slice(1));
  });

  it.each(["pending_confirmation", "confirmed", "completed"] as const)(
    "horário ocupado (%s): não grava nada e oferece os mais próximos",
    async (status) => {
      const business = await createOpenBusiness();
      const { id } = await bookFor(business);
      await adminDb.appointment.update({ where: { id }, data: { status } });
      expect(await alternativesTo(bookFor(business))).toEqual(
        // 09:00 e 11:00 estão à mesma distância: no empate, o mais cedo.
        isoAt("09:00", "09:15", "09:30", "10:30", "10:45"),
      );
      expect(await storedAppointments(business.tenantId)).toHaveLength(1);
    },
  );

  it.each([
    { reason: "o negócio está fechado", clock: "08:00" },
    { reason: "o atendimento passaria do fechamento", clock: "17:45" },
    { reason: "o horário está fora da grade", clock: "10:07" },
  ])("o cliente não marca quando $reason", async ({ clock }) => {
    const business = await createOpenBusiness();
    const alternatives = await alternativesTo(bookFor(business, { startsAt: at(clock) }));
    expect(alternatives).toHaveLength(5);
  });

  it("feriado, pausa, bloqueio e dia sem turno fecham a agenda", async () => {
    const business = await createOpenBusiness();
    const { tenantId, professional } = business;
    const professionalId = professional.id;
    const [holiday, dayOff] = ["2027-03-05", "2027-03-06"];
    await adminDb.businessClosure.create({
      data: { tenantId, date: new Date(holiday), kind: "holiday", name: "Aniversário da cidade" },
    });
    await adminDb.professionalShift.deleteMany({ where: { tenantId, weekday: 6 } });
    await adminDb.professionalBreak.create({
      data: { tenantId, professionalId, weekday: 4, startMinute: 720, endMinute: 780 },
    });
    await adminDb.timeBlock.createMany({
      data: [
        { tenantId, professionalId, startsAt: at("14:00"), endsAt: at("15:00") },
        { tenantId, professionalId: null, startsAt: at("16:00"), endsAt: at("17:00") },
      ],
    });

    const refused = [
      at("10:00", holiday),
      at("10:00", dayOff),
      ...["11:45", "12:30", "13:45", "14:30", "15:45", "16:30"].map((clock) => at(clock)),
    ];
    for (const startsAt of refused) {
      // Nem para a equipe: quem quiser atender nesse horário tira o bloqueio antes.
      for (const actor of [customerActor(), staffActor()]) {
        await alternativesTo(bookFor(business, { startsAt, actor }));
      }
    }
    for (const clock of ["11:30", "13:00", "13:30", "15:00", "15:30", "17:00"]) {
      await bookFor(business, { startsAt: at(clock) });
    }
  });

  it("o cliente respeita a antecedência mínima e a máxima do serviço", async () => {
    const business = await createOpenBusiness({
      service: { minAdvanceMinutes: 120, maxAdvanceDays: 3 },
    });
    await alternativesTo(bookFor(business, { startsAt: at("10:45", "2027-03-01") }));
    await bookFor(business, { startsAt: at("11:00", "2027-03-01") });
    await bookFor(business, { startsAt: at("17:30", "2027-03-04") });
    await alternativesTo(bookFor(business, { startsAt: at("09:00", "2027-03-05") }));
  });

  it("a equipe vê também os horários que a antecedência esconde do cliente", async () => {
    const { tenantId, service } = await createOpenBusiness({
      service: { minAdvanceMinutes: 4 * 24 * 60, maxAdvanceDays: 5 },
    });
    const [tooSoon, tooFar] = [THURSDAY, "2027-03-07"];
    const countFor = async (bookedBy: "customer" | "staff", date: string) => {
      const search = { serviceId: service.id, professionalId: null, bookedBy };
      return (await searchOpenings(tenantId, { ...search, from: date, to: date }, NOW)).length;
    };
    expect(await countFor("customer", tooSoon)).toBe(0);
    expect(await countFor("customer", tooFar)).toBe(0);
    expect(await countFor("staff", tooSoon)).toBe(35);
    expect(await countFor("staff", tooFar)).toBe(35);
  });

  it("atendimento de mais de um dia fecha também os dias vizinhos", async () => {
    const oneDay = 24 * 60;
    const business = await createOpenBusiness({
      service: {
        durationMinutes: oneDay,
        bufferBeforeMinutes: oneDay,
        bufferAfterMinutes: oneDay,
      },
    });
    const { tenantId, service } = business;
    const allDay = { where: { tenantId }, data: { startMinute: 0, endMinute: oneDay } };
    await adminDb.businessHour.updateMany(allDay);
    await adminDb.professionalShift.updateMany(allDay);
    // Marcado para quinta ao meio-dia, toma da quarta ao sábado, sempre ao meio-dia.
    await bookFor(business, { startsAt: at("12:00") });

    const startsOn = async (date: string) => {
      const search = { serviceId: service.id, professionalId: null, bookedBy: "staff" as const };
      const openings = await searchOpenings(tenantId, { ...search, from: date, to: date }, NOW);
      return openings.map(({ startsAt }) => startsAt);
    };
    expect((await startsOn("2027-03-01")).at(-1)).toEqual(at("12:00", "2027-03-01"));
    expect(await startsOn("2027-03-02")).toEqual([]);
    expect((await startsOn("2027-03-07")).at(0)).toEqual(at("12:00", "2027-03-07"));
  });

  it("a equipe encaixa fora da grade e da antecedência, mas não em cima de outro", async () => {
    const business = await createOpenBusiness({ service: { minAdvanceMinutes: 120 } });
    const actor = staffActor();
    const now = at("10:05", "2027-03-01");
    // Chegou sem hora marcada às 10:00 e já está sendo atendido.
    await bookFor(business, { actor, startsAt: at("10:00", "2027-03-01") }, now);
    await bookFor(business, { actor, startsAt: at("10:37", "2027-03-01") }, now);
    await alternativesTo(bookFor(business, { actor, startsAt: at("10:50", "2027-03-01") }, now));
    // O que já terminou não é encaixe.
    await alternativesTo(bookFor(business, { actor, startsAt: at("09:30", "2027-03-01") }, now));
  });

  it("sem preferência, vai para quem tem o dia mais vazio", async () => {
    const business = await createOpenBusiness({ professionals: 3 });
    const [first, second, third] = business.team;
    const book = async (clock: string, professionalId: string | null = null) =>
      (await bookFor(business, { startsAt: at(clock), professionalId })).professional.id;

    // Todos vazios: ordem de cadastro.
    expect(await book("09:00")).toBe(first?.id);
    expect(await book("11:00")).toBe(second?.id);
    await book("14:00", third?.id);
    await book("15:00", third?.id);
    expect(await book("16:00")).toBe(first?.id);
    // O mais vazio às 9h está ocupado: fica com o próximo.
    expect(await book("09:00")).toBe(second?.id);
  });

  it("com preferência, só vale o profissional pedido, inclusive nas alternativas", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const [, second] = business.team;
    const request = { professionalId: second?.id ?? "" };
    expect((await bookFor(business, request)).professional.id).toBe(second?.id);

    const customer = { name: "Outra pessoa", phone: uniquePhone() };
    const error = await failure(bookFor(business, { ...request, customer }));
    expect(error).toBeInstanceOf(SlotUnavailableError);
    const { alternatives } = error as SlotUnavailableError;
    expect(alternatives).toHaveLength(5);
    expect(new Set(alternatives.flatMap((opening) => opening.professionalIds))).toEqual(
      new Set([second?.id]),
    );
  });

  it("recusa serviço ou profissional fora do catálogo", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const { tenantId, service, team } = business;
    const [first, second] = team;
    await adminDb.professional.update({ where: { id: first?.id }, data: { active: false } });
    await adminDb.professionalService.deleteMany({ where: { professionalId: second?.id } });
    const other = await adminDb.service.create({
      data: { tenantId, name: "Fora do catálogo", durationMinutes: 30, priceCents: 0 },
    });

    const requests = [
      { professionalId: first?.id },
      { professionalId: second?.id },
      { professionalId: null },
      { serviceId: other.id },
      { serviceId: crypto.randomUUID() },
    ];
    for (const request of requests) {
      expect(await failure(bookFor(business, request))).toBeInstanceOf(ServiceUnavailableError);
    }
    await adminDb.professional.update({ where: { id: first?.id }, data: { active: true } });
    await bookFor(business);
    await adminDb.service.update({ where: { id: service.id }, data: { active: false } });
    expect(await failure(bookFor(business))).toBeInstanceOf(ServiceUnavailableError);
  });

  it("cria um lembrete para cada regra que ainda dá tempo, com o evento na hora certa", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    await bookFor(business);
    await bookFor(business, { startsAt: at("14:00", "2027-03-01") });
    await bookFor(business, { startsAt: at("10:30", "2027-03-01") });

    const reminders = await adminDb.reminder.findMany({
      where: { tenantId },
      orderBy: { dueAt: "asc" },
    });
    // Marcado para daqui a 1h30: nem o de 2 h antes daria tempo.
    expect(reminders.map(({ dueAt }) => dueAt)).toEqual([
      at("12:00", "2027-03-01"),
      at("10:00", "2027-03-03"),
      at("08:00", THURSDAY),
    ]);
    const events = await storedEvents(tenantId, "reminder.due");
    const expected = reminders.map(({ id, dueAt }) => [{ reminderId: id }, dueAt]);
    expect(events.map(({ payload, availableAt }) => [payload, availableAt])).toEqual(
      expect.arrayContaining(expected),
    );
    expect(events).toHaveLength(3);
  });
});

describe("cliente do agendamento", () => {
  it("é encontrado pelo telefone, e o nome já cadastrado não muda", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const phone = uniquePhone();
    await bookFor(business, { customer: { name: "João", phone } });
    await bookFor(business, { startsAt: at("11:00"), customer: { name: "Outro nome", phone } });

    const customers = await adminDb.customer.findMany({ where: { tenantId, phone } });
    expect(customers).toMatchObject([{ name: "João" }]);
    const appointments = await adminDb.appointment.findMany({
      where: { customerId: customers[0]?.id },
    });
    expect(appointments).toHaveLength(2);
  });

  it("que só tinha telefone ganha o nome quando se apresenta", async () => {
    const business = await createOpenBusiness();
    const mine = { tenantId: business.tenantId, phone: uniquePhone() };
    await adminDb.customer.create({ data: mine });
    await bookFor(business, { customer: { name: "Bia", phone: mine.phone } });
    expect(await adminDb.customer.findMany({ where: mine })).toMatchObject([{ name: "Bia" }]);
  });

  it("pode ter só nome, no balcão", async () => {
    const business = await createOpenBusiness();
    await bookFor(business, { actor: staffActor(), customer: { name: "Seu Zé" } });
    const [appointment] = await adminDb.appointment.findMany({
      where: { tenantId: business.tenantId },
      include: { customer: true },
    });
    expect(appointment?.customer).toMatchObject({ name: "Seu Zé", phone: null });
  });

  it("precisa existir e não ter sido anonimizado", async () => {
    const business = await createOpenBusiness();
    const { id } = await adminDb.customer.create({
      data: { tenantId: business.tenantId, anonymizedAt: NOW },
    });
    for (const customer of [{ id }, { id: crypto.randomUUID() }]) {
      expect(await failure(bookFor(business, { customer }))).toBeInstanceOf(NotFoundError);
    }
  });

  it("nem estar deixando de existir neste instante, porque virou outro cadastro", async () => {
    const business = await createOpenBusiness();
    const { id } = await createCustomer(business.tenantId);
    let booking: Promise<unknown> | undefined;
    await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM customers WHERE id = ${id}::uuid FOR UPDATE`;
      booking = failure(bookFor(business, { customer: { id } }));
      await untilBlocking(tx);
      const anonymous = { name: null, phone: null, anonymizedAt: NOW };
      await tx.customer.update({ where: { id }, data: anonymous });
    });
    expect(await booking).toBeInstanceOf(NotFoundError);
    expect(await storedAppointments(business.tenantId)).toEqual([]);
  });
});

describe("repetir o mesmo pedido", () => {
  it("devolve o mesmo agendamento, mesmo que as repetições cheguem juntas", async () => {
    const business = await createOpenBusiness();
    const key = newRequest();
    const send = () => bookAppointment(bookingFor(business), key, NOW);
    const answers = await Promise.all([send(), send(), send()]);
    answers.push(await send());

    expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
    expect(await storedAppointments(business.tenantId)).toHaveLength(1);
  });

  it("com dados diferentes é recusado", async () => {
    const business = await createOpenBusiness();
    const key = newRequest();
    await bookAppointment(bookingFor(business), key, NOW);
    const changed = bookingFor(business, { startsAt: at("15:00") });
    expect(await failure(bookAppointment(changed, key, NOW))).toBeInstanceOf(
      IdempotencyKeyReusedError,
    );
  });

  it("depois de uma recusa, tenta de novo de verdade", async () => {
    const business = await createOpenBusiness();
    const { id: appointmentId } = await bookFor(business);
    const key = newRequest();
    await alternativesTo(bookAppointment(bookingFor(business), key, NOW));

    const { tenantId } = business;
    const change = { tenantId, appointmentId, actor: staffActor(), authorize: allowed };
    await cancelAppointment(change, NOW);
    expect((await bookAppointment(bookingFor(business), key, NOW)).startsAt).toEqual(at("10:00"));
  });

  it("um dia depois, a chave já não vale", async () => {
    const business = await createOpenBusiness();
    const key = newRequest();
    await bookAppointment(bookingFor(business), key, NOW);
    const nextDay = addMinutes(NOW, 24 * 60);
    await alternativesTo(bookAppointment(bookingFor(business), key, nextDay));
  });
});

/** Um agendamento de quinta às 10:00 e como mexer nele. */
async function withAppointment(options?: Parameters<typeof createOpenBusiness>[0]) {
  const business = await createOpenBusiness(options);
  const booked = await bookFor(business);
  return { business, booked, change: changeOf(business, booked.id) };
}

const changeOf = ({ tenantId, customer }: OpenBusinessFixture, appointmentId: string) => ({
  tenantId,
  appointmentId,
  actor: customerActor(customer.id),
  authorize: allowed,
});

describe("cancelar", () => {
  it("libera o horário, cala os lembretes e avisa a lista de espera", async () => {
    const { business, booked, change } = await withAppointment({
      service: { bufferAfterMinutes: 10 },
    });
    const { tenantId, professional } = business;
    expect((await cancelAppointment(change, NOW)).status).toBe("cancelled");

    const reminders = await adminDb.reminder.findMany({ where: { tenantId } });
    expect(reminders.map(({ status }) => status)).toEqual(["skipped", "skipped"]);
    expect(await storedEvents(tenantId, "agenda.released")).toMatchObject([
      {
        payload: {
          professionalId: professional.id,
          from: at("10:00").toISOString(),
          until: at("10:40").toISOString(),
        },
      },
    ]);
    const audit = await adminDb.auditLog.findMany({ where: { tenantId, action: "cancelled" } });
    expect(audit).toMatchObject([
      { entityId: booked.id, before: { status: "confirmed" }, after: { status: "cancelled" } },
    ]);
    await bookFor(business);
  });

  it("cancelar de novo responde igual, sem repetir os efeitos", async () => {
    const { business, change } = await withAppointment();
    const answers = await Promise.all([
      cancelAppointment(change, NOW),
      cancelAppointment(change, NOW),
    ]);
    answers.push(await cancelAppointment(change, NOW));
    expect(answers.map(({ status }) => status)).toEqual(["cancelled", "cancelled", "cancelled"]);

    const { tenantId } = business;
    expect(await storedEvents(tenantId, "agenda.released")).toHaveLength(1);
    expect(await adminDb.auditLog.count({ where: { tenantId, action: "cancelled" } })).toBe(1);
  });

  it("o cliente cancela até o prazo do negócio, e nem um minuto depois", async () => {
    const { change } = await withAppointment({ settings: { cancelMinNoticeMinutes: 180 } });
    const error = await failure(cancelAppointment(change, at("07:01")));
    expect(error).toBeInstanceOf(TooLateToChangeError);
    expect((error as TooLateToChangeError).details).toEqual({ minNoticeMinutes: 180 });
    expect((await cancelAppointment(change, at("07:00"))).status).toBe("cancelled");
  });

  it("a equipe cancela fora do prazo", async () => {
    const { change } = await withAppointment();
    const byStaff = { ...change, actor: staffActor() };
    expect((await cancelAppointment(byStaff, at("09:59"))).status).toBe("cancelled");
  });

  it.each(["completed", "no_show", "rescheduled"] as const)(
    "não cancela o que está %s",
    async (status) => {
      const { booked, change } = await withAppointment();
      await adminDb.appointment.update({ where: { id: booked.id }, data: { status } });
      const byStaff = { ...change, actor: staffActor() };
      expect(await failure(cancelAppointment(byStaff, NOW))).toBeInstanceOf(
        AppointmentNotActiveError,
      );
    },
  );

  it("para quem não pode mexer, nada muda", async () => {
    const { business, change } = await withAppointment();
    const authorize = () => {
      throw new NotFoundError();
    };
    expect(await failure(cancelAppointment({ ...change, authorize }, NOW))).toBeInstanceOf(
      NotFoundError,
    );
    expect(await storedAppointments(business.tenantId)).toMatchObject([{ status: "confirmed" }]);
  });
});

describe("remarcar", () => {
  const moving = (
    change: ReturnType<typeof changeOf>,
    clock: string,
    overrides: Partial<Parameters<typeof rescheduleAppointment>[0]> = {},
    now = NOW,
  ) =>
    rescheduleAppointment(
      { ...change, source: "public_page", startsAt: at(clock), ...overrides },
      newRequest(),
      now,
    );

  it("troca o horário guardando o histórico, o preço combinado e os lembretes certos", async () => {
    const { business, booked, change } = await withAppointment();
    const { tenantId, service } = business;
    await adminDb.service.update({ where: { id: service.id }, data: { priceCents: 99_00 } });

    const moved = await moving(change, "15:00");
    expect(moved).toMatchObject({ startsAt: at("15:00"), status: "confirmed", priceCents: 50_00 });
    expect(await storedAppointments(tenantId)).toMatchObject([
      { id: booked.id, status: "rescheduled" },
      { id: moved.id, rescheduledFromId: booked.id, status: "confirmed" },
    ]);
    const reminders = await adminDb.reminder.findMany({ where: { tenantId } });
    const statusesOf = (appointmentId: string) =>
      reminders
        .filter((reminder) => reminder.appointmentId === appointmentId)
        .map(({ status }) => status);
    expect(statusesOf(booked.id)).toEqual(["skipped", "skipped"]);
    expect(statusesOf(moved.id)).toEqual(["scheduled", "scheduled"]);
    expect(await storedEvents(tenantId, "agenda.released")).toMatchObject([
      { payload: { from: at("10:00").toISOString(), until: at("10:30").toISOString() } },
    ]);
    const audit = await adminDb.auditLog.findMany({ where: { tenantId, action: "rescheduled" } });
    expect(audit).toMatchObject([
      { entityId: booked.id, after: { status: "rescheduled", rescheduledToId: moved.id } },
    ]);
  });

  it("pode ir para um horário que cruza o antigo", async () => {
    const { change } = await withAppointment();
    expect((await moving(change, "10:15")).startsAt).toEqual(at("10:15"));
  });

  it("se o novo horário está ocupado, o antigo continua valendo", async () => {
    const { business, booked, change } = await withAppointment();
    const { tenantId } = business;
    await bookFor(business, { startsAt: at("15:00") });
    const alternatives = await alternativesTo(moving(change, "15:00"));
    expect(alternatives).toEqual(isoAt("14:00", "14:15", "14:30", "15:30", "15:45"));

    const stored = await adminDb.appointment.findUniqueOrThrow({ where: { id: booked.id } });
    expect(stored.status).toBe("confirmed");
    const reminders = await adminDb.reminder.findMany({ where: { appointmentId: booked.id } });
    expect(reminders.map(({ status }) => status)).toEqual(["scheduled", "scheduled"]);
    expect(await storedEvents(tenantId, "agenda.released")).toEqual([]);
  });

  it("fica com o mesmo profissional, salvo se pedir outro ou qualquer um", async () => {
    const { business, change } = await withAppointment({ professionals: 2 });
    const [first, second] = business.team;
    const moved = await moving(change, "11:00");
    expect(moved.professional.id).toBe(first?.id);

    const toSecond = await moving(changeOf(business, moved.id), "11:00", {
      professionalId: second?.id,
    });
    expect(toSecond.professional.id).toBe(second?.id);

    await bookFor(business, { startsAt: at("16:00"), professionalId: second?.id });
    const toAnyone = await moving(changeOf(business, toSecond.id), "16:00", {
      professionalId: null,
    });
    expect(toAnyone.professional.id).toBe(first?.id);
  });

  it("para o mesmo horário e profissional não é uma remarcação", async () => {
    const { business, change } = await withAppointment();
    expect(await failure(moving(change, "10:00"))).toBeInstanceOf(SameSlotError);
    expect(await storedAppointments(business.tenantId)).toMatchObject([{ status: "confirmed" }]);
  });

  it("o cliente respeita o prazo do negócio, contado do horário antigo; a equipe, não", async () => {
    const { change } = await withAppointment({ settings: { rescheduleMinNoticeMinutes: 180 } });
    expect(await failure(moving(change, "15:00", {}, at("07:01")))).toBeInstanceOf(
      TooLateToChangeError,
    );
    const actor = staffActor();
    expect((await moving(change, "15:00", { actor }, at("09:59"))).startsAt).toEqual(at("15:00"));
  });

  it("continua possível depois que o serviço sai do catálogo", async () => {
    const { business, change } = await withAppointment();
    await adminDb.service.update({ where: { id: business.service.id }, data: { active: false } });
    expect((await moving(change, "15:00")).startsAt).toEqual(at("15:00"));
  });

  it("feita pela equipe, não confirma presença no lugar do cliente", async () => {
    const { business, booked, change } = await withAppointment();
    const status = "pending_confirmation";
    await adminDb.appointment.update({ where: { id: booked.id }, data: { status } });
    const byStaff = await moving(change, "15:00", { actor: staffActor() });
    expect(byStaff.status).toBe(status);
    const byCustomer = await moving(changeOf(business, byStaff.id), "16:00");
    expect(byCustomer.status).toBe("confirmed");
  });

  it("o mesmo agendamento só é remarcado uma vez; o mesmo pedido devolve o mesmo resultado", async () => {
    const { business, change } = await withAppointment();
    const key = newRequest();
    const request = { ...change, source: "public_page" as const, startsAt: at("15:00") };
    const first = await rescheduleAppointment(request, key, NOW);
    expect(await rescheduleAppointment(request, key, NOW)).toEqual(first);
    expect(await failure(moving(change, "16:00"))).toBeInstanceOf(AppointmentNotActiveError);
    expect(await storedAppointments(business.tenantId)).toHaveLength(2);
  });
});
