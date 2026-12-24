import { beforeAll, describe, expect, it } from "vitest";
import { POST as cancel } from "@/app/api/appointments/[id]/cancel/route";
import { POST as reschedule } from "@/app/api/appointments/[id]/reschedule/route";
import { GET as listAppointments, POST as book } from "@/app/api/appointments/route";
import { GET as availability } from "@/app/api/availability/route";
import {
  GET as readSchedule,
  PUT as saveSchedule,
} from "@/app/api/professionals/[id]/schedule/route";
import { DELETE as deleteBlock } from "@/app/api/time-blocks/[id]/route";
import { GET as listBlocks, POST as block } from "@/app/api/time-blocks/route";
import { DELETE as leave } from "@/app/api/waitlist/[id]/route";
import { GET as listWaiting, POST as wait } from "@/app/api/waitlist/route";
import { PANEL_LIMIT } from "@/server/modules/auth/protected-route";
import { rateLimiter } from "@/server/platform/http/rate-limit";
import { DAY, signIn, slot } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createMember,
  createOpenBusiness,
  uniquePhone,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call, request, sessionCookieFor } from "../support/http";
import { at } from "../support/scheduling";

const day = { from: DAY, to: DAY };

describe("agenda pelo painel", () => {
  let business: OpenBusinessFixture;
  let cookie: string;
  beforeAll(async () => {
    business = await createOpenBusiness();
    cookie = await signIn(business.tenantId);
  });

  const bookAt = (clock: string, extra: object = {}) =>
    call(book, "POST", {
      cookie,
      body: {
        serviceId: business.service.id,
        startsAt: slot(clock),
        customerId: business.customer.id,
        ...extra,
      },
    });
  const agenda = async () =>
    (await call(listAppointments, "GET", { cookie, query: day })).body.appointments;

  it("marca, remarca e cancela, e a agenda do dia acompanha", async () => {
    const booked = await bookAt("10:00");
    expect(booked.status).toBe(201);
    expect(booked.body.appointment).toEqual({
      id: expect.any(String),
      status: "confirmed",
      startsAt: slot("10:00"),
      endsAt: slot("10:30"),
      priceCents: 50_00,
      service: { id: business.service.id, name: "Corte" },
      professional: { id: business.professional.id, name: "Rita" },
    });
    const { id } = booked.body.appointment;
    expect(await agenda()).toMatchObject([
      { id, customerName: "Cliente", serviceName: "Corte", professionalName: "Rita" },
    ]);

    const moved = await call(reschedule, "POST", {
      cookie,
      params: { id },
      body: { startsAt: slot("14:00") },
    });
    expect(moved.status).toBe(201);
    const { id: newId } = moved.body.appointment;
    expect(newId).not.toBe(id);
    expect(await agenda()).toMatchObject([{ id: newId, startsAt: slot("14:00") }]);

    const cancelled = await call(cancel, "POST", { cookie, params: { id: newId } });
    expect(cancelled).toMatchObject({
      status: 200,
      body: { appointment: { status: "cancelled" } },
    });
    expect(await agenda()).toMatchObject([{ id: newId, status: "cancelled" }]);

    const membership = await adminDb.membership.findFirstOrThrow({ where: idOf(business) });
    const history = await adminDb.auditLog.findMany({
      where: { tenantId: business.tenantId, entityType: "appointment" },
      orderBy: { id: "asc" },
    });
    expect(history.map(({ action }) => action)).toEqual([
      "booked",
      "booked",
      "rescheduled",
      "cancelled",
    ]);
    expect(new Set(history.map(({ actorId }) => actorId))).toEqual(new Set([membership.id]));
  });

  it("horário ocupado: 409 com os livres mais próximos", async () => {
    await bookAt("11:00");
    const { status, body } = await bookAt("11:00", { customerId: undefined, customerName: "Ana" });
    expect(status).toBe(409);
    expect(body.error).toMatchObject({
      code: "slot_unavailable",
      message: "Este horário não está disponível.",
      correlationId: expect.any(String),
    });
    expect(body.error.alternatives[0]).toEqual({
      startsAt: expect.any(String),
      professionalIds: [business.professional.id],
    });
    expect(body.error.alternatives.map(({ startsAt }: { startsAt: string }) => startsAt)).toContain(
      slot("11:30"),
    );
  });

  it("repetir o pedido com a mesma chave devolve o mesmo agendamento", async () => {
    const same = {
      cookie,
      key: "clique-duplo-1",
      body: {
        serviceId: business.service.id,
        startsAt: slot("15:00"),
        customerId: business.customer.id,
      },
    };
    const first = await call(book, "POST", same);
    const second = await call(book, "POST", same);
    expect(second).toMatchObject({ status: 201, body: first.body });

    // Na mão de outra pessoa, a mesma chave é outro pedido: o horário já está ocupado.
    const colleague = await signIn(business.tenantId);
    const third = await call(book, "POST", { ...same, cookie: colleague });
    expect(third).toMatchObject({ status: 409, body: { error: { code: "slot_unavailable" } } });
  });

  it("sem Idempotency-Key, recusa antes de marcar", async () => {
    const body = {
      serviceId: business.service.id,
      startsAt: slot("16:00"),
      customerId: business.customer.id,
    };
    const response = await book(request("POST", { cookie, body }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "idempotency_key_required" } });
    expect(
      await adminDb.appointment.count({ where: { startsAt: at("16:00", DAY), ...idOf(business) } }),
    ).toBe(0);
  });

  it("cadastra quem está chegando pelo telefone, do jeito que foi digitado", async () => {
    const phone = uniquePhone();
    const typed = `(${phone.slice(3, 5)}) ${phone.slice(5, 10)}-${phone.slice(10)}`;
    const { status } = await bookAt("16:30", {
      customerId: undefined,
      customerName: "  Bia  ",
      customerPhone: typed,
    });
    expect(status).toBe(201);
    expect(await adminDb.customer.findFirst({ where: { ...idOf(business), phone } })).toMatchObject(
      {
        name: "Bia",
      },
    );
  });

  it("horários livres: sem os ocupados, com quem atende", async () => {
    await bookAt("12:00");
    const query = { ...day, serviceId: business.service.id };
    const { status, body } = await call(availability, "GET", { cookie, query });
    expect(status).toBe(200);
    const starts = body.openings.map(({ startsAt }: { startsAt: string }) => startsAt);
    expect(starts).toContain(slot("09:00"));
    expect(starts).not.toContain(slot("12:00"));
    expect(body.openings[0].professionalIds).toEqual([business.professional.id]);
  });

  it.each([
    ["segundos quebrados", { startsAt: slot("10:00").replace("00.000Z", "30.000Z") }, "startsAt"],
    ["data sem fuso", { startsAt: `${DAY}T10:00:00` }, "startsAt"],
    ["ano absurdo", { startsAt: "9999-12-31T10:00:00Z" }, "startsAt"],
    ["profissional que não é ID", { professionalId: "rita" }, "professionalId"],
    ["ninguém para atender", { customerId: undefined }, "customerName"],
    ["cliente escolhido e digitado", { customerName: "Ana" }, "customerName"],
    ["telefone sem DDD", { customerId: undefined, customerPhone: "98765-4321" }, "customerPhone"],
    ["nome com quebra de linha", { customerId: undefined, customerName: "A\nB" }, "customerName"],
    ["nome com caractere nulo", { customerId: undefined, customerName: "A\0B" }, "customerName"],
  ])("recusa %s, dizendo qual campo corrigir", async (_, wrong, field) => {
    const { status, body } = await bookAt("10:00", wrong);
    expect(status).toBe(422);
    expect(Object.keys(body.error.fields)).toEqual([field]);
  });

  it.each([
    ["fim antes do início", { from: DAY, to: "2026-01-01" }],
    ["mais de 31 dias", { from: "2027-01-01", to: "2027-02-01" }],
    ["data que não existe", { from: "2027-02-29", to: "2027-03-01" }],
    ["ano zero", { from: "0000-01-01", to: "0000-01-02" }],
    ["sem o fim", { from: DAY }],
  ])("consulta recusa período com %s", async (_, query) => {
    for (const route of [listAppointments, listBlocks]) {
      const { status, body } = await call(route, "GET", { cookie, query });
      expect(status).toBe(422);
      expect(body.error.code).toBe("validation_failed");
    }
  });

  it("aceita os 31 dias de um mês inteiro", async () => {
    const query = { from: "2027-01-01", to: "2027-01-31" };
    expect((await call(listAppointments, "GET", { cookie, query })).status).toBe(200);
  });

  it("endereço com ID malformado é 404", async () => {
    const { status } = await call(cancel, "POST", { cookie, params: { id: "123" } });
    expect(status).toBe(404);
  });
});

describe("bloqueios, turnos e espera pelo painel", () => {
  it("bloqueia, mostra quem ficou no meio e reabre", async () => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId, { role: "admin" });
    const caught = await adminDb.appointment.create({
      data: appointmentData(business, { startsAt: at("10:00", DAY) }),
    });

    const created = await call(block, "POST", {
      cookie,
      body: {
        professionalId: null,
        startsAt: slot("09:00"),
        endsAt: slot("12:00"),
        reason: "Dedetização",
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.affected).toMatchObject([{ id: caught.id, status: "confirmed" }]);

    const listed = await call(listBlocks, "GET", { cookie, query: day });
    expect(listed.body.blocks).toEqual([created.body.block]);

    const params = { id: created.body.block.id };
    expect((await call(deleteBlock, "DELETE", { cookie, params })).status).toBe(204);
    expect((await call(listBlocks, "GET", { cookie, query: day })).body.blocks).toEqual([]);
  });

  it("recusa bloqueio invertido, no passado ou sem dizer de quem é", async () => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId);
    const wrongs = [
      [{ startsAt: slot("12:00"), endsAt: slot("12:00") }, "endsAt"],
      [{ startsAt: slot("09:00", "2026-01-05"), endsAt: slot("10:00", "2026-01-05") }, "endsAt"],
      [{ professionalId: undefined }, "professionalId"],
    ] as const;
    for (const [wrong, field] of wrongs) {
      const valid = { professionalId: null, startsAt: slot("09:00"), endsAt: slot("12:00") };
      const { status, body } = await call(block, "POST", { cookie, body: { ...valid, ...wrong } });
      expect(status).toBe(422);
      expect(Object.keys(body.error.fields)).toEqual([field]);
    }
    expect(await adminDb.timeBlock.count({ where: idOf(business) })).toBe(0);
  });

  it("troca a semana do profissional e mostra quem ficou fora do expediente", async () => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId);
    const params = { id: business.professional.id };
    const outside = await adminDb.appointment.create({
      data: appointmentData(business, { startsAt: at("17:00", DAY) }),
    });

    const everyDay = [0, 1, 2, 3, 4, 5, 6];
    const body = {
      shifts: everyDay.map((weekday) => ({ weekday, startMinute: 540, endMinute: 960 })),
      breaks: everyDay.map((weekday) => ({
        weekday,
        startMinute: 720,
        endMinute: 780,
        label: "Almoço",
      })),
    };
    const saved = await call(saveSchedule, "PUT", { cookie, params, body });
    expect(saved).toMatchObject({
      status: 200,
      body: { schedule: body, affected: [{ id: outside.id }] },
    });
    expect((await call(readSchedule, "GET", { cookie, params })).body).toEqual({ schedule: body });
  });

  it.each([
    ["sobrepostos", [interval(540, 720), interval(700, 800)]],
    ["repetidos", [interval(540, 720), interval(540, 600)]],
    ["invertidos", [interval(720, 540)]],
    ["depois da meia-noite", [interval(540, 1441)]],
    ["em dia que não existe", [{ ...interval(540, 720), weekday: 7 }]],
  ])("recusa turnos %s e mantém os que havia", async (_, shifts) => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId);
    const { status, body } = await call(saveSchedule, "PUT", {
      cookie,
      params: { id: business.professional.id },
      body: { shifts, breaks: [] },
    });
    expect(status).toBe(422);
    expect(Object.keys(body.error.fields)).toEqual(["shifts"]);
    expect(await adminDb.professionalShift.count({ where: idOf(business) })).toBe(7);
  });

  it("põe na espera quando está cheio, lista e tira", async () => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId);
    const body = {
      serviceId: business.service.id,
      from: slot("10:00"),
      until: slot("10:30"),
      customerId: business.customer.id,
    };

    const early = await call(wait, "POST", { cookie, body });
    expect(early).toMatchObject({
      status: 409,
      body: { error: { code: "slots_available", alternatives: [{ startsAt: slot("10:00") }] } },
    });

    await adminDb.appointment.create({
      data: appointmentData(business, { startsAt: at("10:00", DAY) }),
    });
    const joined = await call(wait, "POST", { cookie, body });
    expect(joined.status).toBe(201);
    const { entries } = (await call(listWaiting, "GET", { cookie })).body;
    expect(entries).toMatchObject([
      { id: joined.body.id, customer: { name: "Cliente" }, from: slot("10:00"), offer: null },
    ]);

    const params = { id: joined.body.id };
    expect((await call(leave, "DELETE", { cookie, params })).status).toBe(204);
    expect((await call(listWaiting, "GET", { cookie })).body.entries).toEqual([]);
  });
});

describe("quem só cuida da própria agenda", () => {
  let business: OpenBusinessFixture;
  let cookie: string;
  let mine: string;
  let theirs: string;
  beforeAll(async () => {
    business = await createOpenBusiness({ professionals: 2 });
    [mine = "", theirs = ""] = business.team.map(({ id }) => id);
    cookie = await signIn(business.tenantId, { role: "staff", professionalId: mine });
  });

  const booking = (clock: string, professionalId?: string | null) => ({
    serviceId: business.service.id,
    startsAt: slot(clock),
    customerId: business.customer.id,
    professionalId,
  });
  const appointmentOf = (professionalId: string, clock: string) =>
    adminDb.appointment.create({
      data: appointmentData(business, { startsAt: at(clock, DAY), professionalId }),
    });

  it("em 'qualquer profissional', marca consigo; com outro, recusa", async () => {
    const own = await call(book, "POST", { cookie, body: booking("10:00", null) });
    expect(own.body.appointment.professional.id).toBe(mine);
    const other = await call(book, "POST", { cookie, body: booking("11:00", theirs) });
    expect(other).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
  });

  it("vê só a própria agenda, e pedir a de outro é recusado", async () => {
    await appointmentOf(theirs, "12:00");
    const { appointments } = (await call(listAppointments, "GET", { cookie, query: day })).body;
    const owners = appointments.map((item: { professionalId: string }) => item.professionalId);
    expect(new Set(owners)).toEqual(new Set([mine]));

    const services = { serviceId: business.service.id };
    const { openings } = (
      await call(availability, "GET", { cookie, query: { ...day, ...services } })
    ).body;
    expect(openings[0].professionalIds).toEqual([mine]);

    const query = { ...day, professionalId: theirs };
    for (const route of [listAppointments, listBlocks]) {
      expect((await call(route, "GET", { cookie, query })).status).toBe(403);
    }
    expect(
      (await call(availability, "GET", { cookie, query: { ...query, ...services } })).status,
    ).toBe(403);
  });

  it("não cancela nem remarca o atendimento de outro, nem passa o seu para outro", async () => {
    const { id: other } = await appointmentOf(theirs, "14:00");
    const { id: own } = await appointmentOf(mine, "14:00");
    const attempts = [
      call(cancel, "POST", { cookie, params: { id: other } }),
      call(reschedule, "POST", {
        cookie,
        params: { id: other },
        body: { startsAt: slot("15:00"), professionalId: mine },
      }),
      call(reschedule, "POST", {
        cookie,
        params: { id: own },
        body: { startsAt: slot("15:00"), professionalId: theirs },
      }),
    ];
    for (const attempt of attempts) expect((await attempt).status).toBe(403);
    const untouched = await adminDb.appointment.findMany({ where: { id: { in: [other, own] } } });
    expect(untouched.map(({ status }) => status)).toEqual(["confirmed", "confirmed"]);

    const moved = await call(reschedule, "POST", {
      cookie,
      params: { id: own },
      body: { startsAt: slot("15:00"), professionalId: null },
    });
    expect(moved.body.appointment.professional.id).toBe(mine);
  });

  it("bloqueia e reabre só a própria agenda, não a do negócio inteiro", async () => {
    const hours = { startsAt: slot("16:00"), endsAt: slot("17:00") };
    const blockFor = (professionalId: string | null) =>
      call(block, "POST", { cookie, body: { ...hours, professionalId } });
    expect((await blockFor(null)).status).toBe(403);
    expect((await blockFor(theirs)).status).toBe(403);
    const own = await blockFor(mine);
    expect(own.status).toBe(201);
    expect(
      (await call(deleteBlock, "DELETE", { cookie, params: { id: own.body.block.id } })).status,
    ).toBe(204);

    for (const professionalId of [null, theirs]) {
      const { id } = await adminDb.timeBlock.create({
        data: {
          ...idOf(business),
          professionalId,
          startsAt: at("16:00", DAY),
          endsAt: at("17:00", DAY),
        },
      });
      expect((await call(deleteBlock, "DELETE", { cookie, params: { id } })).status).toBe(403);
      await adminDb.timeBlock.delete({ where: { id } });
    }
  });

  it("na espera, vê e tira só quem espera por si", async () => {
    const waiting = async (professionalId: string | null) =>
      adminDb.waitlistEntry.create({
        data: {
          ...idOf(business),
          professionalId,
          customerId: (await createCustomer(business.tenantId)).id,
          serviceId: business.service.id,
          earliestAt: at("09:00", DAY),
          latestAt: at("18:00", DAY),
        },
      });
    const [own, other, anyone] = [await waiting(mine), await waiting(theirs), await waiting(null)];

    const { entries } = (await call(listWaiting, "GET", { cookie })).body;
    expect(entries.map(({ id }: { id: string }) => id)).toEqual([own.id]);
    for (const { id } of [other, anyone]) {
      expect((await call(leave, "DELETE", { cookie, params: { id } })).status).toBe(403);
    }
    expect((await call(leave, "DELETE", { cookie, params: { id: own.id } })).status).toBe(204);
  });

  it("não mexe em turnos, nem nos próprios", async () => {
    const params = { id: mine };
    expect((await call(readSchedule, "GET", { cookie, params })).status).toBe(403);
    const body = { shifts: [], breaks: [] };
    expect((await call(saveSchedule, "PUT", { cookie, params, body })).status).toBe(403);
    expect(await adminDb.professionalShift.count({ where: { professionalId: mine } })).toBe(7);
  });

  it("com permissão para ver todos, vê tudo e continua alterando só o seu", async () => {
    const professional = await adminDb.professional.create({
      data: { ...idOf(business), name: "Terceira" },
    });
    const seesAll = await signIn(business.tenantId, {
      role: "staff",
      professionalId: professional.id,
      canViewAllSchedules: true,
    });
    const { appointments } = (await call(listAppointments, "GET", { cookie: seesAll, query: day }))
      .body;
    const owners = appointments.map((item: { professionalId: string }) => item.professionalId);
    expect(new Set(owners)).toEqual(new Set([mine, theirs]));
    const other = await call(book, "POST", { cookie: seesAll, body: booking("17:30", theirs) });
    expect(other.status).toBe(403);
  });

  it("sem profissional ligado, a conta não alcança agenda nenhuma", async () => {
    const loose = await signIn(business.tenantId, { role: "staff" });
    expect((await call(listAppointments, "GET", { cookie: loose, query: day })).status).toBe(403);
    expect((await call(listWaiting, "GET", { cookie: loose })).status).toBe(403);
    const attempt = await call(book, "POST", { cookie: loose, body: booking("17:30", null) });
    expect(attempt.status).toBe(403);
  });
});

it("segura uma tela em laço, sem parar o resto da equipe", async () => {
  const { tenantId } = await createOpenBusiness();
  const { user, membership } = await createMember(tenantId);
  const [looping, colleague] = [await sessionCookieFor(user.email), await signIn(tenantId)];
  const open = (cookie: string) => call(listAppointments, "GET", { cookie, query: day });

  await rateLimiter(PANEL_LIMIT).consume(membership.id, PANEL_LIMIT.points - 1);
  expect((await open(looping)).status).toBe(200);
  const refused = await open(looping);
  expect(refused).toMatchObject({ status: 429, body: { error: { code: "rate_limited" } } });
  expect((await open(colleague)).status).toBe(200);
});

it("o negócio usa o próprio fuso para dizer o que é o dia", async () => {
  const business = await createOpenBusiness();
  await adminDb.tenant.update({
    where: { id: business.tenantId },
    data: { timezone: "America/Manaus" },
  });
  const cookie = await signIn(business.tenantId);
  // 23:30 em Manaus é 00:30 do dia seguinte em São Paulo.
  const lateNight = addMinutes(at("23:30", DAY), 60);
  await adminDb.appointment.create({ data: appointmentData(business, { startsAt: lateNight }) });
  const { appointments } = (await call(listAppointments, "GET", { cookie, query: day })).body;
  expect(appointments).toHaveLength(1);
});

const idOf = ({ tenantId }: { tenantId: string }) => ({ tenantId });

function interval(startMinute: number, endMinute: number) {
  return { weekday: 1, startMinute, endMinute };
}
