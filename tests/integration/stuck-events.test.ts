import { beforeEach, describe, expect, it } from "vitest";
import { GET as alerts } from "@/app/api/alerts/route";
import { POST as handle } from "@/app/api/stuck-events/route";
import { listStuckEvents } from "@/server/modules/outbox/stuck-events";
import { signIn } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createMember,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call, sessionCookieFor } from "../support/http";
import { processEvents } from "../support/outbox";
import { at } from "../support/scheduling";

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

describe("avisos do painel", () => {
  const read = async (session = cookie) => (await call(alerts, "GET", { cookie: session })).body;

  it("conta quem espera por gente e o que a fila abandonou", async () => {
    const nothing = { waitingConversations: 0, unansweredConversations: 0, stuckEvents: 0 };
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
    });
  });
});
