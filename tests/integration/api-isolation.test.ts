import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as cancel } from "@/app/api/appointments/[id]/cancel/route";
import { POST as complete } from "@/app/api/appointments/[id]/complete/route";
import { POST as confirm } from "@/app/api/appointments/[id]/confirm/route";
import { POST as noShow } from "@/app/api/appointments/[id]/no-show/route";
import { GET as moves } from "@/app/api/appointments/[id]/openings/route";
import { POST as reschedule } from "@/app/api/appointments/[id]/reschedule/route";
import { GET as readAppointment } from "@/app/api/appointments/[id]/route";
import { GET as listAppointments, POST as book } from "@/app/api/appointments/route";
import { GET as availability } from "@/app/api/availability/route";
import { DELETE as dropAnswer, PATCH as saveAnswer } from "@/app/api/business/answers/[id]/route";
import { PUT as switchChannel } from "@/app/api/business/channels/[id]/route";
import { DELETE as reopenDay } from "@/app/api/business/closures/[id]/route";
import { POST as closeChat } from "@/app/api/conversations/[id]/close/route";
import { POST as reply } from "@/app/api/conversations/[id]/messages/route";
import { POST as releaseChat } from "@/app/api/conversations/[id]/release/route";
import { GET as readChat } from "@/app/api/conversations/[id]/route";
import { POST as takeChat } from "@/app/api/conversations/[id]/take/route";
import { GET as listChats } from "@/app/api/conversations/route";
import { POST as exportCustomer } from "@/app/api/customers/[id]/export/route";
import { PUT as saveNotices } from "@/app/api/customers/[id]/notices/route";
import { DELETE as eraseCustomer, PATCH as saveCustomer } from "@/app/api/customers/[id]/route";
import { GET as searchCustomers } from "@/app/api/customers/route";
import { PATCH as saveProfessional } from "@/app/api/professionals/[id]/route";
import {
  GET as readSchedule,
  PUT as saveSchedule,
} from "@/app/api/professionals/[id]/schedule/route";
import { POST as addProfessional } from "@/app/api/professionals/route";
import { POST as cancelByVisitor } from "@/app/api/public/[slug]/appointments/[id]/cancel/route";
import { GET as movesByVisitor } from "@/app/api/public/[slug]/appointments/[id]/openings/route";
import { POST as rescheduleByVisitor } from "@/app/api/public/[slug]/appointments/[id]/reschedule/route";
import {
  GET as visitorAppointments,
  POST as bookByVisitor,
} from "@/app/api/public/[slug]/appointments/route";
import { GET as publicAvailability } from "@/app/api/public/[slug]/availability/route";
import { DELETE as leaveByVisitor } from "@/app/api/public/[slug]/waitlist/[id]/route";
import { POST as accept } from "@/app/api/public/[slug]/waitlist/offers/[id]/accept/route";
import { POST as decline } from "@/app/api/public/[slug]/waitlist/offers/[id]/decline/route";
import { GET as visitorWaits, POST as waitByVisitor } from "@/app/api/public/[slug]/waitlist/route";
import { PATCH as saveService } from "@/app/api/services/[id]/route";
import { POST as addService } from "@/app/api/services/route";
import { POST as handleStuck } from "@/app/api/stuck-events/route";
import { PATCH as saveMember } from "@/app/api/team/[id]/route";
import { DELETE as revokeInvite } from "@/app/api/team/invites/[id]/route";
import { POST as resendInvite } from "@/app/api/team/invites/[id]/resend/route";
import { POST as invite } from "@/app/api/team/invites/route";
import { DELETE as deleteBlock } from "@/app/api/time-blocks/[id]/route";
import { GET as listBlocks, POST as block } from "@/app/api/time-blocks/route";
import { DELETE as leave } from "@/app/api/waitlist/[id]/route";
import { GET as listWaiting, POST as wait } from "@/app/api/waitlist/route";
import { publish } from "@/server/modules/outbox/events";
import { withTenant } from "@/server/platform/db";
import type { RouteHandler } from "@/server/platform/http/route";
import { DAY, signIn, slot, visit } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createMember,
  createOpenBusiness,
  uniquePhone,
} from "../support/fixtures";
import { call, type Method } from "../support/http";
import { processEvents } from "../support/outbox";
import { at } from "../support/scheduling";

type Answer = Awaited<ReturnType<typeof call>>;

/** Um negócio com um de cada coisa que outro poderia tentar alcançar. */
async function createTarget(phone: string) {
  const business = await createOpenBusiness();
  const { tenantId, service, professional } = business;
  const customer = await createCustomer(tenantId, { phone, name: "Cliente dos dois" });
  const startsAt = at("10:00", DAY);
  const endsAt = addMinutes(startsAt, 30);
  const appointment = await adminDb.appointment.create({
    data: { ...appointmentData(business, { startsAt }), customerId: customer.id },
  });
  const reminder = await adminDb.reminder.create({
    data: { tenantId, appointmentId: appointment.id, minutesBefore: 120, dueAt: startsAt },
  });
  const timeBlock = await adminDb.timeBlock.create({
    data: { tenantId, startsAt: at("17:00", DAY), endsAt: at("18:00", DAY) },
  });
  const entry = await adminDb.waitlistEntry.create({
    data: {
      tenantId,
      customerId: customer.id,
      serviceId: service.id,
      professionalId: professional.id,
      status: "offered",
      earliestAt: startsAt,
      latestAt: endsAt,
    },
  });
  const offer = await adminDb.waitlistOffer.create({
    data: {
      tenantId,
      entryId: entry.id,
      professionalId: professional.id,
      startsAt: at("11:00", DAY),
      endsAt: at("11:30", DAY),
      expiresAt: endsAt,
    },
  });
  const conversation = await adminDb.conversation.create({
    data: { tenantId, channelId: business.channel.id, customerId: customer.id },
  });
  const message = await adminDb.message.create({
    data: {
      tenantId,
      conversationId: conversation.id,
      direction: "outbound",
      status: "queued",
      authorType: "system",
      body: "Olá!",
    },
  });
  const closure = await adminDb.businessClosure.create({
    data: { tenantId, date: new Date("2030-12-25"), kind: "holiday", name: "Natal" },
  });
  const answer = await adminDb.readyAnswer.create({
    data: { tenantId, title: "Vagas", keywords: ["vaga"], answer: "Temos." },
  });
  const { membership } = await createMember(tenantId, { role: "staff" });
  const openInvite = await adminDb.memberInvite.create({
    data: { tenantId, email: `${customer.id}@exemplo.test`, role: "staff", expiresAt: endsAt },
  });
  const stuck = await adminDb.outboxEvent.create({
    data: { tenantId, type: "x", payload: {}, dedupeKey: "parado", status: "dead", attempts: 8 },
  });
  return {
    ...business,
    customer,
    appointment,
    reminder,
    timeBlock,
    entry,
    offer,
    conversation,
    message,
    closure,
    answer,
    membership,
    openInvite,
    stuck,
  };
}

/** Tudo o que o banco guarda de um negócio, tabela por tabela. */
async function snapshot(tenantId: string) {
  const tables = await adminDb.$queryRaw<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'tenant_id' ORDER BY 1`;
  const rows: Record<string, unknown> = {};
  for (const { name } of tables) {
    rows[name] = await adminDb.$queryRawUnsafe(
      `SELECT t::text FROM ${name} t WHERE tenant_id = $1::uuid ORDER BY 1`,
      tenantId,
    );
  }
  return rows;
}

const samePhone = uniquePhone();
let mine: Awaited<ReturnType<typeof createTarget>>;
let theirs: Awaited<ReturnType<typeof createTarget>>;
let cookie: string;
let visitor: Awaited<ReturnType<typeof visit>>;
beforeAll(async () => {
  // A mesma pessoa é cliente dos dois negócios: confirmar o telefone em um não abre o outro.
  [mine, theirs] = [await createTarget(samePhone), await createTarget(samePhone)];
  cookie = await signIn(mine.tenantId, { role: "owner" });
  visitor = await visit(mine, samePhone);
});

const day = { from: DAY, to: DAY };
const hour = { startsAt: slot("13:00") };
const window = { from: slot("10:00"), until: slot("10:30") };
const noShifts = { shifts: [], breaks: [] };
const person = { role: "staff", professionalId: null, canViewAllSchedules: false };
const readyAnswer = { title: "Vagas", keywords: ["vaga"], answer: "Não temos." };
const serviceOf = (...professionalIds: string[]) => ({
  name: "Serviço novo",
  description: "",
  durationMinutes: 30,
  priceCents: 10_00,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minAdvanceMinutes: 0,
  maxAdvanceDays: 30,
  active: true,
  professionalIds,
});
const professionalOf = (...serviceIds: string[]) => ({
  name: "Profissional novo",
  active: true,
  serviceIds,
});

describe("o dono de um negócio com os IDs de outro", () => {
  const asOwner = (route: RouteHandler, method: Method, options: object = {}) =>
    call(route, method, { cookie, ...options });

  it.each<[string, () => Promise<Answer>]>([
    ["cancelar", () => asOwner(cancel, "POST", { params: { id: theirs.appointment.id } })],
    [
      "remarcar",
      () => asOwner(reschedule, "POST", { params: { id: theirs.appointment.id }, body: hour }),
    ],
    [
      "passar o seu para um profissional de lá",
      () =>
        asOwner(reschedule, "POST", {
          params: { id: mine.appointment.id },
          body: { ...hour, professionalId: theirs.professional.id },
        }),
    ],
    [
      "marcar um serviço de lá",
      () =>
        asOwner(book, "POST", {
          body: { ...hour, serviceId: theirs.service.id, customerId: mine.customer.id },
        }),
    ],
    [
      "marcar com um profissional de lá",
      () =>
        asOwner(book, "POST", {
          body: {
            ...hour,
            serviceId: mine.service.id,
            professionalId: theirs.professional.id,
            customerId: mine.customer.id,
          },
        }),
    ],
    [
      "marcar para um cliente de lá",
      () =>
        asOwner(book, "POST", {
          body: { ...hour, serviceId: mine.service.id, customerId: theirs.customer.id },
        }),
    ],
    [
      "ver horários de um serviço de lá",
      () => asOwner(availability, "GET", { query: { ...day, serviceId: theirs.service.id } }),
    ],
    [
      "ver horários de um profissional de lá",
      () =>
        asOwner(availability, "GET", {
          query: { ...day, serviceId: mine.service.id, professionalId: theirs.professional.id },
        }),
    ],
    [
      "bloquear um profissional de lá",
      () =>
        asOwner(block, "POST", {
          body: { ...hour, endsAt: slot("14:00"), professionalId: theirs.professional.id },
        }),
    ],
    [
      "reabrir um bloqueio de lá",
      () => asOwner(deleteBlock, "DELETE", { params: { id: theirs.timeBlock.id } }),
    ],
    [
      "ler os turnos de lá",
      () => asOwner(readSchedule, "GET", { params: { id: theirs.professional.id } }),
    ],
    [
      "apagar os turnos de lá",
      () =>
        asOwner(saveSchedule, "PUT", { params: { id: theirs.professional.id }, body: noShifts }),
    ],
    [
      "pôr um cliente de lá na espera",
      () =>
        asOwner(wait, "POST", {
          body: { ...window, serviceId: mine.service.id, customerId: theirs.customer.id },
        }),
    ],
    [
      "esperar por um serviço de lá",
      () =>
        asOwner(wait, "POST", {
          body: { ...window, serviceId: theirs.service.id, customerId: mine.customer.id },
        }),
    ],
    [
      "tirar alguém da espera de lá",
      () => asOwner(leave, "DELETE", { params: { id: theirs.entry.id } }),
    ],
    [
      "ler uma conversa de lá",
      () => asOwner(readChat, "GET", { params: { id: theirs.conversation.id } }),
    ],
    [
      "assumir uma conversa de lá",
      () => asOwner(takeChat, "POST", { params: { id: theirs.conversation.id } }),
    ],
    [
      "responder a um cliente de lá",
      () =>
        asOwner(reply, "POST", {
          params: { id: theirs.conversation.id },
          body: { text: "Oi", lastReceivedId: null },
        }),
    ],
    ...(
      [
        ["devolver ao robô", releaseChat],
        ["encerrar", closeChat],
      ] as const
    ).map(([action, route]): [string, () => Promise<Answer>] => [
      `${action} uma conversa de lá`,
      () =>
        asOwner(route, "POST", {
          params: { id: theirs.conversation.id },
          body: { lastReceivedId: null },
        }),
    ]),
    [
      "abrir um agendamento de lá",
      () => asOwner(readAppointment, "GET", { params: { id: theirs.appointment.id } }),
    ],
    [
      "ver para onde um agendamento de lá pode ir",
      () => asOwner(moves, "GET", { params: { id: theirs.appointment.id }, query: day }),
    ],
    ...(
      [
        ["confirmar", confirm, undefined],
        ["concluir", complete, { endedAt: null }],
        ["marcar falta em", noShow, undefined],
      ] as const
    ).map(([action, route, body]): [string, () => Promise<Answer>] => [
      `${action} um agendamento de lá`,
      () => asOwner(route, "POST", { params: { id: theirs.appointment.id }, body }),
    ]),
    [
      "mudar um serviço de lá",
      () =>
        asOwner(saveService, "PATCH", {
          params: { id: theirs.service.id },
          body: { name: "Outro", professionals: { add: [], remove: [theirs.professional.id] } },
        }),
    ],
    [
      "mudar um profissional de lá",
      () =>
        asOwner(saveProfessional, "PATCH", {
          params: { id: theirs.professional.id },
          body: { name: "Outro", services: { add: [], remove: [theirs.service.id] } },
        }),
    ],
    [
      "corrigir o cadastro de um cliente de lá",
      () =>
        asOwner(saveCustomer, "PATCH", {
          params: { id: theirs.customer.id },
          body: { name: "Outro", phone: null },
        }),
    ],
    [
      "calar os avisos de um cliente de lá",
      () =>
        asOwner(saveNotices, "PUT", {
          params: { id: theirs.customer.id },
          body: { wantsNotices: false },
        }),
    ],
    [
      "baixar os dados de um cliente de lá",
      () => asOwner(exportCustomer, "POST", { params: { id: theirs.customer.id } }),
    ],
    [
      "apagar os dados de um cliente de lá",
      () => asOwner(eraseCustomer, "DELETE", { params: { id: theirs.customer.id } }),
    ],
    [
      "reabrir um feriado de lá",
      () => asOwner(reopenDay, "DELETE", { params: { id: theirs.closure.id } }),
    ],
    [
      "mudar uma resposta pronta de lá",
      () => asOwner(saveAnswer, "PATCH", { params: { id: theirs.answer.id }, body: readyAnswer }),
    ],
    [
      "apagar uma resposta pronta de lá",
      () => asOwner(dropAnswer, "DELETE", { params: { id: theirs.answer.id } }),
    ],
    [
      "desligar um número de lá",
      () =>
        asOwner(switchChannel, "PUT", {
          params: { id: theirs.channel.id },
          body: { active: false },
        }),
    ],
    [
      "desativar alguém da equipe de lá",
      () =>
        asOwner(saveMember, "PATCH", {
          params: { id: theirs.membership.id },
          body: { ...person, active: false },
        }),
    ],
    [
      "reenviar um convite de lá",
      () => asOwner(resendInvite, "POST", { params: { id: theirs.openInvite.id } }),
    ],
    [
      "cancelar um convite de lá",
      () => asOwner(revokeInvite, "DELETE", { params: { id: theirs.openInvite.id } }),
    ],
  ])("não consegue %s: 404, e nada muda lá", async (_, attempt) => {
    const before = await snapshot(theirs.tenantId);
    const { status, body } = await attempt();
    expect(status).toBe(404);
    expect(JSON.stringify(body)).not.toContain("Cliente dos dois");
    expect(await snapshot(theirs.tenantId)).toEqual(before);
  });

  it.each<[string, () => Promise<Answer>]>([
    [
      "um serviço seu a um profissional de lá",
      () => asOwner(addService, "POST", { body: serviceOf(theirs.professional.id) }),
    ],
    [
      "um profissional seu a um serviço de lá",
      () => asOwner(addProfessional, "POST", { body: professionalOf(theirs.service.id) }),
    ],
    [
      "um serviço seu, já cadastrado, a um profissional de lá",
      () =>
        asOwner(saveService, "PATCH", {
          params: { id: mine.service.id },
          body: { professionals: { add: [theirs.professional.id], remove: [] } },
        }),
    ],
    [
      "um profissional seu, já cadastrado, a um serviço de lá",
      () =>
        asOwner(saveProfessional, "PATCH", {
          params: { id: mine.professional.id },
          body: { services: { add: [theirs.service.id], remove: [] } },
        }),
    ],
    [
      "alguém da sua equipe a um profissional de lá",
      () =>
        asOwner(saveMember, "PATCH", {
          params: { id: mine.membership.id },
          body: { ...person, professionalId: theirs.professional.id, active: true },
        }),
    ],
    [
      "um convite seu a um profissional de lá",
      () =>
        asOwner(invite, "POST", {
          body: {
            ...person,
            email: "convite@exemplo.test",
            professionalId: theirs.professional.id,
          },
        }),
    ],
  ])("não consegue ligar %s, e nada muda dos dois lados", async (_, attempt) => {
    const before = [await snapshot(mine.tenantId), await snapshot(theirs.tenantId)];
    expect([404, 422]).toContain((await attempt()).status);
    expect([await snapshot(mine.tenantId), await snapshot(theirs.tenantId)]).toEqual(before);
  });

  it("tirar dos seus cadastros quem é de lá não muda nada lá", async () => {
    const before = await snapshot(theirs.tenantId);
    const removals = [
      await asOwner(saveService, "PATCH", {
        params: { id: mine.service.id },
        body: { professionals: { add: [], remove: [theirs.professional.id] } },
      }),
      await asOwner(saveProfessional, "PATCH", {
        params: { id: mine.professional.id },
        body: { services: { add: [], remove: [theirs.service.id] } },
      }),
    ];
    expect(removals.map(({ status }) => status)).toEqual([200, 200]);
    expect(await snapshot(theirs.tenantId)).toEqual(before);
  });

  it("não devolve à fila nem cala um envio de lá", async () => {
    const before = await snapshot(theirs.tenantId);
    for (const action of ["retry", "dismiss"]) {
      const body = { action, ids: [theirs.stuck.id] };
      expect((await asOwner(handleStuck, "POST", { body })).body).toEqual({ count: 0 });
    }
    expect(await snapshot(theirs.tenantId)).toEqual(before);
  });

  it("procurar pelo telefone de quem é cliente dos dois acha só o seu", async () => {
    const { body } = await asOwner(searchCustomers, "GET", { query: { search: samePhone } });
    expect(body.customers.map(({ id }: { id: string }) => id)).toEqual([mine.customer.id]);
  });

  it("as listas trazem só o que é seu, mesmo filtrando pelo profissional de lá", async () => {
    const lists = [
      (await asOwner(listAppointments, "GET", { query: day })).body.appointments,
      (await asOwner(listBlocks, "GET", { query: day })).body.blocks,
      (await asOwner(listWaiting, "GET")).body.entries,
      (await asOwner(listChats, "GET")).body.conversations,
    ].map((items: { id: string }[]) => items.map(({ id }) => id));
    expect(lists).toEqual([
      [mine.appointment.id],
      [mine.timeBlock.id],
      [mine.entry.id],
      [mine.conversation.id],
    ]);
    // O ponto de partida da página também não serve para espiar o outro lado.
    const after = { after: theirs.conversation.id };
    expect((await asOwner(listChats, "GET", { query: after })).body.conversations).toEqual([]);
    const before = { before: theirs.message.id };
    const params = { id: mine.conversation.id };
    const history = await asOwner(readChat, "GET", { params, query: before });
    expect(history.body.conversation.messages).toEqual([]);

    const query = { ...day, professionalId: theirs.professional.id };
    const filtered = await asOwner(listAppointments, "GET", { query });
    expect(filtered.body.appointments).toEqual([]);
  });
});

describe("quem confirmou o telefone em um negócio, com os IDs de outro", () => {
  const asVisitor = (route: RouteHandler, method: Method, id?: string, options: object = {}) =>
    call(route, method, {
      ...visitor,
      params: { ...visitor.params, ...(id && { id }) },
      ...options,
    });
  const named = { customerName: "Cliente" };

  it.each<[string, () => Promise<Answer>]>([
    ["cancelar", () => asVisitor(cancelByVisitor, "POST", theirs.appointment.id)],
    [
      "remarcar",
      () => asVisitor(rescheduleByVisitor, "POST", theirs.appointment.id, { body: hour }),
    ],
    [
      "ver para onde remarcar",
      () => asVisitor(movesByVisitor, "GET", theirs.appointment.id, { query: day }),
    ],
    [
      "marcar um serviço de lá",
      () =>
        asVisitor(bookByVisitor, "POST", undefined, {
          body: { ...hour, ...named, serviceId: theirs.service.id, expectedPriceCents: 0 },
        }),
    ],
    [
      "ver horários de lá",
      () =>
        asVisitor(publicAvailability, "GET", undefined, {
          query: { ...day, serviceId: theirs.service.id },
        }),
    ],
    [
      "esperar por um serviço de lá",
      () =>
        asVisitor(waitByVisitor, "POST", undefined, {
          body: { ...window, ...named, serviceId: theirs.service.id },
        }),
    ],
    ["sair da espera de lá", () => asVisitor(leaveByVisitor, "DELETE", theirs.entry.id)],
    [
      "aceitar a oferta de lá",
      () => asVisitor(accept, "POST", theirs.offer.id, { body: { expectedPriceCents: 0 } }),
    ],
    ["recusar a oferta de lá", () => asVisitor(decline, "POST", theirs.offer.id)],
  ])("não consegue %s: 404, e nada muda lá", async (_, attempt) => {
    const before = await snapshot(theirs.tenantId);
    expect((await attempt()).status).toBe(404);
    expect(await snapshot(theirs.tenantId)).toEqual(before);
  });

  it("vê só o que tem neste negócio", async () => {
    const { appointments } = (await asVisitor(visitorAppointments, "GET")).body;
    expect(appointments).toMatchObject([{ id: mine.appointment.id }]);
    const { entries } = (await asVisitor(visitorWaits, "GET")).body;
    expect(entries).toMatchObject([{ id: mine.entry.id, offer: { id: mine.offer.id } }]);
  });

  it("precisa confirmar o telefone de novo no outro", async () => {
    const params = { slug: theirs.tenant.slug };
    expect((await call(visitorAppointments, "GET", { ...visitor, params })).status).toBe(401);
  });
});

it("a mesma chave de idempotência em dois negócios são dois pedidos", async () => {
  const theirCookie = await signIn(theirs.tenantId);
  const bookAt = (business: typeof mine, session: string) =>
    call(book, "POST", {
      cookie: session,
      key: "chave-repetida",
      body: { ...hour, serviceId: business.service.id, customerId: business.customer.id },
    });
  const [here, there] = [await bookAt(mine, cookie), await bookAt(theirs, theirCookie)];
  expect([here.status, there.status]).toEqual([201, 201]);
  expect(here.body.appointment.id).not.toBe(there.body.appointment.id);
});

it("evento do worker com os IDs de outro negócio não alcança nada lá", async () => {
  // O que os testes de cima geraram aqui não interessa.
  await processEvents(mine.tenantId, new Date());
  const { id: eventId } = await adminDb.outboxEvent.create({
    data: {
      tenantId: theirs.tenantId,
      type: "message.queued",
      payload: { messageId: theirs.message.id },
      dedupeKey: "de lá",
      status: "done",
    },
  });
  const before = await snapshot(theirs.tenantId);
  const { from, until } = window;
  const [reminderId, offerId, entryId] = [theirs.reminder.id, theirs.offer.id, theirs.entry.id];
  const professionalId = theirs.professional.id;
  const [appointmentId, conversationId] = [theirs.appointment.id, theirs.conversation.id];
  const failure = { eventId, code: "meta_131026", unreachable: true };
  await withTenant(mine.tenantId, (db) =>
    publish(db, mine.tenantId, [
      { type: "reminder.due", subject: "x", payload: { reminderId } },
      { type: "agenda.released", subject: "x", payload: { professionalId, from, until } },
      { type: "waitlist.offered", subject: "x", payload: { offerId } },
      { type: "waitlist.offer_expired", subject: "x", payload: { offerId } },
      { type: "waitlist.returned", subject: "x", payload: { entryId } },
      { type: "waitlist.entry_expired", subject: "x", payload: { entryId } },
      { type: "appointment.changed", subject: "x", payload: { appointmentId, change: "booked" } },
      { type: "conversation.received", subject: "x", payload: { conversationId } },
      { type: "message.queued", subject: "x", payload: { messageId: theirs.message.id } },
      { type: "delivery.failed", subject: "x", payload: failure },
    ]),
  );
  expect(await processEvents(mine.tenantId, new Date())).toEqual([]);
  expect(await snapshot(theirs.tenantId)).toEqual(before);
  const untouched = { tenantId: mine.tenantId, attempts: 0, availableAt: { lte: new Date() } };
  expect(await adminDb.outboxEvent.count({ where: untouched })).toBe(0);
});

describe("toda rota da API exige quem é", async () => {
  const API = join(process.cwd(), "src/app/api");
  /** Abertas de propósito. Qualquer outra tem que recusar quem chega sem se identificar. */
  const OPEN = [
    "POST auth/login",
    "POST auth/logout",
    // Quem abre estas ainda não tem como entrar: o que vale é o segredo do link.
    "POST auth/invite",
    "POST auth/invite/accept",
    "POST auth/password-reset",
    "POST auth/password-reset/confirm",
    "GET public/[slug]",
    "GET public/[slug]/availability",
    "POST public/[slug]/verifications",
    "POST public/[slug]/verifications/[id]/confirm",
    // Sair sem ter entrado não é erro.
    "DELETE public/[slug]/visit",
  ];
  const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

  const files = readdirSync(API, { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith("route.ts"),
  );
  const endpoints: { name: string; method: Method; route: RouteHandler }[] = [];
  for (const file of files) {
    const handlers = (await import(join(API, file))) as Record<string, RouteHandler>;
    for (const method of METHODS.filter((candidate) => candidate in handlers)) {
      const name = `${method} ${file.replace(/\/route\.ts$/, "")}`;
      const route = handlers[method];
      if (route) endpoints.push({ name, method: method as Method, route });
    }
  }

  it("as abertas são só as combinadas", () => {
    const names = endpoints.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(OPEN));
    // As demais são as do teste abaixo: se a varredura parasse de achá-las, ele não provaria nada.
    expect(names.length).toBeGreaterThan(OPEN.length + 15);
  });

  it.each(endpoints.filter(({ name }) => !OPEN.includes(name)))(
    "$name recusa sem sessão, antes de olhar os dados",
    async ({ method, route }) => {
      const { status, body } = await call(route, method, {
        params: { slug: mine.tenant.slug, id: mine.appointment.id },
        ...(method !== "GET" && { body: { qualquer: "coisa" } }),
      });
      expect(status).toBe(401);
      expect(body.error).not.toHaveProperty("fields");
    },
  );
});
