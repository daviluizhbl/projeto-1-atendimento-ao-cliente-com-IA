import { beforeEach, describe, expect, it } from "vitest";
import { GET as alerts } from "@/app/api/alerts/route";
import { POST as handle } from "@/app/api/stuck-events/route";
import { closeConversation, replyToCustomer } from "@/server/modules/conversations/staff-actions";
import { DeliveryError } from "@/server/modules/messaging/provider";
import { handleStuckEvents, listStuckEvents } from "@/server/modules/outbox/stuck-events";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { signIn } from "../support/api";
import { startChat, type Chat } from "../support/conversation";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createMember,
  createOpenBusiness,
  uniquePhone,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call, sessionCookieFor } from "../support/http";
import { processEvents } from "../support/outbox";
import { allowed, at, bookFor, newRequest, NOW, staffActor } from "../support/scheduling";
import { deliver } from "../support/webhook";
import { statusWebhook } from "../support/whatsapp";

let business: OpenBusinessFixture;
let cookie: string;
beforeEach(async () => {
  business = await createOpenBusiness();
  cookie = await signIn(business.tenantId, { role: "admin" });
});

/** Um evento que a fila abandonou. */
const abandon = (type: string, payload: object) =>
  adminDb.outboxEvent.create({
    data: {
      tenantId: business.tenantId,
      type,
      payload,
      dedupeKey: crypto.randomUUID(),
      status: "dead",
      attempts: 8,
      lastError: "meta_131026",
    },
  });

async function abandonedAppointment() {
  const appointment = await adminDb.appointment.create({
    data: appointmentData(business, { startsAt: at("10:00") }),
  });
  const payload = { appointmentId: appointment.id, change: "booked" };
  return { appointment, event: await abandon("appointment.changed", payload) };
}

async function openConversation(status: "automated" | "waiting_human" = "automated") {
  const { tenantId, channel, customer } = business;
  return adminDb.conversation.create({
    data: { tenantId, channelId: channel.id, customerId: customer.id, status },
  });
}

const act = (action: "retry" | "dismiss", ids: string[], session = cookie) =>
  call(handle, "POST", { cookie: session, body: { action, ids } });

describe("envios que a fila abandonou", () => {
  it("diz de quem é cada um, sem guardar nome nem telefone na fila", async () => {
    const { appointment, event } = await abandonedAppointment();
    const conversation = await openConversation();
    const message = await adminDb.message.create({
      data: {
        tenantId: business.tenantId,
        conversationId: conversation.id,
        direction: "outbound",
        status: "failed",
        authorType: "ai",
        body: "Oi",
      },
    });
    await abandon("message.queued", { messageId: message.id });
    await abandon("reminder.due", { reminderId: crypto.randomUUID() });

    const { events, total } = await listStuckEvents(business.tenantId);
    const customer = { id: business.customer.id, name: "Cliente" };
    expect(total).toBe(3);
    expect(events).toMatchObject([
      {
        id: event.id,
        type: "appointment.changed",
        errorCode: "meta_131026",
        customer,
        startsAt: appointment.startsAt,
      },
      { type: "message.queued", customer, conversationId: conversation.id, startsAt: null },
      // O que o evento cita pode não existir mais.
      { type: "reminder.due", customer: null, conversationId: null },
    ]);
  });

  it("tentar de novo devolve à fila com todas as tentativas", async () => {
    const { event } = await abandonedAppointment();
    expect((await act("retry", [event.id])).body).toEqual({ count: 1 });
    expect(
      await adminDb.outboxEvent.findUniqueOrThrow({
        where: { id: event.id },
        omit: { sequence: true },
      }),
    ).toMatchObject({ status: "pending", attempts: 0 });
    expect(await processEvents(business.tenantId, new Date())).toMatchObject([
      { content: { kind: "appointment_notice", change: "booked" } },
    ]);
    expect((await listStuckEvents(business.tenantId)).total).toBe(0);
  });

  it("deixar para lá tira da lista e do aviso, sem enviar", async () => {
    const { event } = await abandonedAppointment();
    expect((await act("dismiss", [event.id])).body).toEqual({ count: 1 });
    expect(await listStuckEvents(business.tenantId)).toEqual({ events: [], total: 0 });
    expect((await adminDb.outboxEvent.findFirstOrThrow({ where: { id: event.id } })).status).toBe(
      "dead",
    );
    // O que já saiu da lista não volta por um clique em uma tela velha.
    expect((await act("retry", [event.id])).body).toEqual({ count: 0 });
  });

  it("dois cliques juntos devolvem uma vez só", async () => {
    const { event } = await abandonedAppointment();
    const answers = await Promise.all([act("retry", [event.id]), act("retry", [event.id])]);
    expect(answers.map(({ body }) => body.count).sort()).toEqual([0, 1]);
    const audit = await adminDb.auditLog.findMany({ where: { entityId: event.id } });
    expect(audit.map(({ action }) => action)).toEqual(["retried"]);
  });

  it("não mexe no que não foi abandonado, nem no de outro negócio", async () => {
    const { tenantId } = business;
    const done = await adminDb.outboxEvent.create({
      data: { tenantId, type: "x", payload: {}, dedupeKey: "feito", status: "done" },
    });
    const other = await createOpenBusiness();
    const theirs = await adminDb.outboxEvent.create({
      data: {
        tenantId: other.tenantId,
        type: "x",
        payload: {},
        dedupeKey: "de lá",
        status: "dead",
      },
    });
    expect((await act("retry", [done.id, theirs.id])).body).toEqual({ count: 0 });
    expect((await act("retry", [])).status).toBe(422);
  });

  it("quem só atende não mexe na fila", async () => {
    const { event } = await abandonedAppointment();
    const staff = await signIn(business.tenantId, { role: "staff" });
    expect((await act("dismiss", [event.id], staff)).status).toBe(403);
  });
});

/** A Meta recusa o que se manda, e a fila desiste na primeira tentativa. */
const refusing = () => ({
  name: "fake" as const,
  send: () => Promise.reject(new DeliveryError("meta_131000", "refused")),
});

/** O que o clique em "Tentar de novo" faz, no relógio do teste. */
const retry = (ids: string[], now: Date) =>
  handleStuckEvents(business.tenantId, { action: "retry", ids }, staffActor(), now);

const stuckIds = async () => (await listStuckEvents(business.tenantId)).events.map(({ id }) => id);

describe("tentar de novo uma resposta de conversa", () => {
  /** Alguém escreveu, e a resposta do robô não saiu. */
  async function createUnanswered() {
    const chat = startChat(business);
    await chat.write("agendar");
    await chat.receive({ resolveProvider: refusing });
    return chat;
  }

  /** Um minuto depois do que já foi dito, alguém da equipe responde. */
  async function reply(chat: Chat, text: string): Promise<void> {
    const { tenantId } = business;
    chat.wait(1);
    const { id: conversationId, messages } = await chat.stored();
    const { membership } = await createMember(tenantId, { role: "admin" });
    const received = messages.filter(({ direction }) => direction === "inbound");
    await replyToCustomer(
      {
        ...{ tenantId, conversationId, text },
        actor: staffActor(membership.id),
        lastReceivedId: received.at(-1)?.id ?? null,
      },
      newRequest(),
      chat.now(),
    );
  }

  async function close(chat: Chat): Promise<void> {
    const { tenantId } = business;
    const { id: conversationId, messages } = await chat.stored();
    const lastReceivedId = messages.find(({ direction }) => direction === "inbound")?.id ?? null;
    const actor = staffActor();
    await closeConversation({ tenantId, conversationId, actor, lastReceivedId });
  }

  it("se nada veio depois dela, sai", async () => {
    const chat = await createUnanswered();
    await retry(await stuckIds(), chat.now());
    expect(await chat.receive()).toEqual([expect.stringContaining("Para que dia?")]);
    expect(await stuckIds()).toEqual([]);
  });

  it.each<[string, (chat: Chat) => unknown]>([
    ["o cliente escreveu depois", (chat) => chat.say("esquece, já resolvi")],
    [
      "a equipe respondeu depois",
      async (chat) => {
        await reply(chat, "Oi! Já vejo para você.");
        await chat.receive();
      },
    ],
    ["a conversa foi encerrada", close],
    // O robô já esqueceu o que perguntava, e os horários que listou podem ter ido embora.
    ["é do robô e tem mais de duas horas", (chat) => chat.wait(121)],
  ])("%s: não sai mais", async (_, move) => {
    const chat = await createUnanswered();
    const [stuck = ""] = await stuckIds();
    await move(chat);
    await retry([stuck], chat.now());
    expect(await chat.receive()).toEqual([]);
    expect(await adminDb.message.findUniqueOrThrow({ where: { id: stuck } })).toMatchObject({
      status: "failed",
    });
    expect(await stuckIds()).toEqual([]);
  });

  it("não segura a resposta nova que espera na fila", async () => {
    const chat = await createUnanswered();
    await reply(chat, "Oi! Já vejo para você.");
    await retry(await stuckIds(), chat.now());
    expect(await chat.receive()).toEqual(["Oi! Já vejo para você."]);
  });

  it("as da equipe saem mesmo horas depois, na ordem em que foram escritas", async () => {
    const chat = startChat(business);
    await chat.say("oi");
    for (const text of ["Temos às 15h.", "Serve para você?"]) {
      await reply(chat, text);
      await chat.receive({ resolveProvider: refusing });
    }
    chat.wait(300);
    await retry((await stuckIds()).reverse(), chat.now());
    expect(await chat.receive()).toEqual(["Temos às 15h.", "Serve para você?"]);
    expect(await stuckIds()).toEqual([]);
  });
});

describe("tentar de novo um aviso", () => {
  const cancel = (appointmentId: string) =>
    cancelAppointment(
      { tenantId: business.tenantId, appointmentId, actor: staffActor(), authorize: allowed },
      NOW,
    );

  it("cancelado por engano e marcado de novo: não diz que foi cancelado", async () => {
    const { tenantId } = business;
    const { id } = await bookFor(business);
    await cancel(id);
    await processEvents(tenantId, NOW, { resolveProvider: refusing });
    await bookFor(business, { actor: staffActor() });
    expect(await processEvents(tenantId, addMinutes(NOW, 1))).toMatchObject([
      { content: { change: "booked" } },
    ]);
    await retry(await stuckIds(), addMinutes(NOW, 2));
    expect(await processEvents(tenantId, addMinutes(NOW, 2))).toEqual([]);
  });

  it("outro horário dela na mesma hora não cala o cancelamento", async () => {
    const duo = await createOpenBusiness({ professionals: 2 });
    const { tenantId, professional, team } = duo;
    const [, colleague] = team;
    await bookFor(duo, { professionalId: colleague?.id });
    const { id: appointmentId } = await bookFor(duo, { professionalId: professional.id });
    await cancelAppointment(
      { tenantId, appointmentId, actor: staffActor(), authorize: allowed },
      NOW,
    );
    expect(await processEvents(tenantId)).toMatchObject([
      { content: { change: "cancelled", professionalName: "Rita" } },
    ]);
  });

  it("o horário já passou: não sai nada", async () => {
    const { tenantId } = business;
    const { id } = await bookFor(business);
    await processEvents(tenantId, addMinutes(at("10:00"), -120), { resolveProvider: refusing });
    await cancel(id);
    await processEvents(tenantId, addMinutes(at("10:00"), -60), { resolveProvider: refusing });
    const stuck = (await listStuckEvents(tenantId)).events;
    expect(stuck.map(({ type }) => type).sort()).toEqual(["appointment.changed", "reminder.due"]);
    await retry(await stuckIds(), at("10:30"));
    expect(await processEvents(tenantId, at("10:30"))).toEqual([]);
    expect(await stuckIds()).toEqual([]);
  });
});

describe("a Meta aceitou e depois avisou que não entregou", () => {
  const fail = (key: string, failedAt: Date) =>
    deliver(
      statusWebhook(business.channel.externalId, {
        ...{ id: `wamid.${key}`, key, status: "failed", code: 131026 },
        at: failedAt,
      }),
    );
  const historyNow = () =>
    adminDb.message.findMany({
      where: { tenantId: business.tenantId },
      orderBy: { createdAt: "asc" },
    });

  it("o cancelamento aparece para a equipe, e sai de novo com o telefone corrigido", async () => {
    const { tenantId, customer } = business;
    const { id: appointmentId, startsAt } = await bookFor(business);
    await cancelAppointment(
      { tenantId, appointmentId, actor: staffActor(), authorize: allowed },
      NOW,
    );
    const [notice] = await processEvents(tenantId);
    const key = notice?.idempotencyKey ?? "";
    await fail(key, NOW);
    await processEvents(tenantId, addMinutes(NOW, 1));
    expect(await listStuckEvents(tenantId)).toMatchObject({
      total: 1,
      events: [
        {
          ...{ id: key, type: "appointment.changed", change: "cancelled", startsAt },
          errorCode: "meta_131026",
          customer: { id: customer.id },
        },
      ],
    });
    expect((await call(alerts, "GET", { cookie })).body).toMatchObject({ stuckEvents: 1 });

    const phone = uniquePhone();
    await adminDb.customer.update({ where: { id: customer.id }, data: { phone } });
    await retry([key], addMinutes(NOW, 2));
    expect(await processEvents(tenantId, addMinutes(NOW, 2))).toMatchObject([
      { to: { phone }, content: { change: "cancelled" } },
    ]);
    // O mesmo aviso no histórico, e não dois.
    expect(await historyNow()).toMatchObject([
      { id: key, status: "sent", errorCode: null, sentAt: addMinutes(NOW, 2) },
    ]);
    expect(await stuckIds()).toEqual([]);

    // A Meta repete o primeiro aviso: já se tratou dele. A falha nova volta para a lista.
    await fail(key, NOW);
    await processEvents(tenantId, addMinutes(NOW, 3));
    expect(await stuckIds()).toEqual([]);
    await fail(key, addMinutes(NOW, 3));
    await processEvents(tenantId, addMinutes(NOW, 4));
    expect(await stuckIds()).toEqual([key]);
    expect(await historyNow()).toMatchObject([{ status: "failed", errorCode: "meta_131026" }]);
  });

  it("o lembrete também, e deixado para lá não volta", async () => {
    const { tenantId } = business;
    await bookFor(business);
    const dayBefore = addMinutes(at("10:00"), -24 * 60);
    const [reminder] = await processEvents(tenantId, dayBefore);
    const key = reminder?.idempotencyKey ?? "";
    await fail(key, dayBefore);
    await processEvents(tenantId, addMinutes(dayBefore, 1));
    expect(await stuckIds()).toEqual([key]);
    await act("dismiss", [key]);
    await fail(key, addMinutes(dayBefore, 1));
    await processEvents(tenantId, addMinutes(dayBefore, 2));
    expect(await stuckIds()).toEqual([]);
  });

  it("o aviso chega com a fila já parada: tentar de novo manda de verdade", async () => {
    const chat = startChat(business);
    await chat.write("agendar");
    await chat.receive({ resolveProvider: refusing });
    const [key = ""] = await stuckIds();
    // Repetido, como a Meta faz.
    for (let time = 0; time < 2; time += 1) {
      await fail(key, NOW);
      await chat.receive();
    }
    await retry([key], chat.now());
    expect(await chat.receive()).toHaveLength(1);
  });

  it.each([
    ["o aviso de que saiu chega atrasado", "sent"],
    ["a Meta repete a falha com o reenvio já na fila", "failed"],
  ])("%s: tentar de novo ainda manda", async (_, status) => {
    const { tenantId } = business;
    await bookFor(business, { actor: staffActor() });
    const [notice] = await processEvents(tenantId);
    const key = notice?.idempotencyKey ?? "";
    await fail(key, addMinutes(NOW, 1));
    await processEvents(tenantId, addMinutes(NOW, 1));

    const report = {
      id: `wamid.${key}`,
      key,
      status,
      ...(status === "failed" && { code: 131026 }),
    };
    const at = status === "sent" ? NOW : addMinutes(NOW, 1);
    const arrive = () => deliver(statusWebhook(business.channel.externalId, { ...report, at }));
    if (status === "sent") await arrive();
    await retry([key], addMinutes(NOW, 2));
    if (status === "failed") await arrive();
    expect(await processEvents(tenantId, addMinutes(NOW, 2))).toHaveLength(1);
    expect(await historyNow()).toMatchObject([
      { status: "sent", errorCode: null, sentAt: addMinutes(NOW, 2) },
    ]);
  });

  it("desistiu, mas tinha saído: tentar de novo só acerta o registro", async () => {
    const chat = startChat(business);
    await chat.write("agendar");
    await chat.receive({ resolveProvider: refusing });
    const [key = ""] = await stuckIds();
    const sent = { id: "wamid.saiu", key, status: "sent", at: NOW };
    await deliver(statusWebhook(business.channel.externalId, sent));
    await retry([key], chat.now());
    expect(await chat.receive()).toEqual([]);
    expect((await chat.stored()).messages.at(-1)).toMatchObject({ status: "sent", sentAt: NOW });
  });
});

describe("avisos do painel", () => {
  const read = async (session = cookie) => (await call(alerts, "GET", { cookie: session })).body;

  it("conta quem espera por gente e o que a fila abandonou", async () => {
    const nothing = {
      ...{ waitingConversations: 0, unansweredConversations: 0, stuckEvents: 0 },
      ...{ exhaustedMessages: null, isUnderAttack: false },
    };
    expect(await read()).toEqual(nothing);
    await openConversation("waiting_human");
    await abandonedAppointment();
    expect(await read()).toEqual({ ...nothing, waitingConversations: 1, stuckEvents: 1 });
  });

  it("conversa assumida e sem resposta: quem assumiu sabe na hora, os outros se demorar", async () => {
    const { tenantId } = business;
    const { membership, user } = await createMember(tenantId, { role: "admin" });
    const { id } = await openConversation("waiting_human");
    await adminDb.conversation.update({
      where: { id },
      data: { status: "human", assignedToId: membership.id },
    });
    const session = await sessionCookieFor(user.email);
    const unanswered = async () => [
      (await read(session)).unansweredConversations,
      (await read()).unansweredConversations,
    ];
    const say = (direction: "inbound" | "outbound", minutesAgo: number) =>
      adminDb.message.create({
        data: {
          ...{ tenantId, conversationId: id, direction, body: "Oi" },
          ...(direction === "inbound"
            ? { status: "received" as const, authorType: "customer" as const }
            : { status: "sent" as const, authorType: "user" as const }),
          createdAt: addMinutes(new Date(), -minutesAgo),
        },
      });
    expect(await unanswered()).toEqual([0, 0]);
    await say("inbound", 30);
    expect(await unanswered()).toEqual([1, 1]);
    await say("outbound", 20);
    expect(await unanswered()).toEqual([0, 0]);
    await say("inbound", 5);
    expect(await unanswered()).toEqual([1, 0]);

    // Encerrada, ninguém mais espera.
    await adminDb.conversation.update({ where: { id }, data: { status: "closed" } });
    expect(await unanswered()).toEqual([0, 0]);
  });

  it("quem só atende não recebe aviso do que não pode abrir", async () => {
    await openConversation("waiting_human");
    const staff = await signIn(business.tenantId, { role: "staff" });
    expect(await read(staff)).toEqual({
      waitingConversations: null,
      unansweredConversations: null,
      stuckEvents: null,
      exhaustedMessages: null,
      isUnderAttack: false,
    });
  });
});
