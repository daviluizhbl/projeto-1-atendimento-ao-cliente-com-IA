import { describe, expect, it } from "vitest";
import { readState } from "@/server/modules/conversations/state";
import type { MessageContent, OutboundMessage } from "@/server/modules/messaging/provider";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { confirmAttendance } from "@/server/modules/scheduling/attendance";
import { AppointmentNotActiveError } from "@/server/modules/scheduling/errors";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { joinWaitlist } from "@/server/modules/scheduling/waitlist/join";
import { CustomerUnreachableError } from "@/server/modules/scheduling/waitlist/errors";
import { startChat } from "../support/conversation";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { untilBlocking, untilQueuedFor } from "../support/locks";
import { processEvents } from "../support/outbox";
import {
  allowed,
  at,
  bookFor,
  customerActor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
  storedEvents,
} from "../support/scheduling";
import { deliver } from "../support/webhook";
import { statusWebhook } from "../support/whatsapp";

const textOf = (content?: MessageContent) => (content?.kind === "text" ? content.text : content);

/** O histórico do cliente com o negócio, do mais antigo ao mais novo. */
const historyOf = (tenantId: string) =>
  adminDb.message.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });

const conversationOf = (tenantId: string) =>
  adminDb.conversation.findFirstOrThrow({ where: { tenantId } });

const optOut = ({ customer }: OpenBusinessFixture) =>
  adminDb.customer.update({ where: { id: customer.id }, data: { optedOutAt: NOW } });

describe("aviso de que a equipe mexeu no horário", () => {
  const byStaff = { actor: staffActor(), authorize: allowed };

  it("marcou, remarcou e cancelou: o cliente sabe de cada um, e fica no histórico", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    const booked = await bookFor(business, { actor: staffActor(), source: "panel" });
    const [first] = await processEvents(tenantId);
    expect(first).toMatchObject({
      to: { phone: customer.phone },
      content: { kind: "appointment_notice", change: "booked", startsAt: at("10:00") },
    });

    const moved = await rescheduleAppointment(
      {
        ...byStaff,
        tenantId,
        appointmentId: booked.id,
        source: "panel",
        startsAt: at("15:00"),
      },
      newRequest(),
      NOW,
    );
    const [second] = await processEvents(tenantId, addMinutes(NOW, 1));
    expect(second?.content).toMatchObject({ change: "rescheduled", startsAt: at("15:00") });

    await cancelAppointment({ ...byStaff, tenantId, appointmentId: moved.id }, NOW);
    const [third] = await processEvents(tenantId, addMinutes(NOW, 2));
    expect(third?.content).toMatchObject({ change: "cancelled", startsAt: at("15:00") });

    expect((await historyOf(tenantId)).map(({ body, status }) => [status, body])).toEqual([
      [
        "sent",
        "Olá! Seu horário em Negócio de teste está marcado: Corte com Rita, quinta-feira, 04/03, às 10:00. Para remarcar ou cancelar, responda por aqui.",
      ],
      [
        "sent",
        "Olá! Seu horário em Negócio de teste mudou. Agora é Corte com Rita, quinta-feira, 04/03, às 15:00. Se não puder, responda por aqui.",
      ],
      [
        "sent",
        "Olá! Seu horário em Negócio de teste foi cancelado: Corte com Rita, quinta-feira, 04/03, às 15:00. Para marcar outro, responda por aqui.",
      ],
    ]);
  });

  it("o que o próprio cliente fez não vira aviso", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const { id } = await bookFor(business);
    await cancelAppointment(
      { tenantId, appointmentId: id, actor: customerActor(), authorize: allowed },
      NOW,
    );
    expect(await processEvents(tenantId)).toEqual([]);
  });

  it("não avisa o que já não é verdade: horário passado ou desfeito logo depois", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const { id } = await bookFor(business, { actor: staffActor() });
    await cancelAppointment({ ...byStaff, tenantId, appointmentId: id }, NOW);
    expect(await processEvents(tenantId)).toMatchObject([{ content: { change: "cancelled" } }]);

    await bookFor(business, { actor: staffActor(), startsAt: at("11:00") });
    expect(await processEvents(tenantId, at("11:00"))).toEqual([]);
  });

  it("quem pediu silêncio ainda sabe que o horário mudou ou foi cancelado", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    await optOut(business);
    const { id } = await bookFor(business, { actor: staffActor() });
    expect(await processEvents(tenantId)).toEqual([]);
    await cancelAppointment({ ...byStaff, tenantId, appointmentId: id }, NOW);
    expect(await processEvents(tenantId)).toMatchObject([{ content: { change: "cancelled" } }]);
  });
});

describe("lembrete que pede confirmação", () => {
  const DAY_BEFORE = addMinutes(at("10:00"), -24 * 60);

  async function createAsked() {
    const business = await createOpenBusiness();
    const { id } = await bookFor(business);
    await processEvents(business.tenantId, DAY_BEFORE);
    const statusNow = async () =>
      (await adminDb.appointment.findUniqueOrThrow({ where: { id } })).status;
    return { ...business, appointmentId: id, statusNow };
  }

  it("põe o horário a confirmar, e a conversa sabe a que o próximo sim responde", async () => {
    const { tenantId, appointmentId, statusNow } = await createAsked();
    expect(await statusNow()).toBe("pending_confirmation");
    const [reminder] = await historyOf(tenantId);
    const { state, status } = await conversationOf(tenantId);
    expect(status).toBe("automated");
    expect(readState(state).pending).toEqual({
      kind: "attendance",
      appointmentId,
      messageId: reminder?.id,
      expiresAt: at("10:00"),
    });
    const audit = await adminDb.auditLog.findMany({
      where: { tenantId, action: "attendance_requested" },
    });
    expect(audit).toMatchObject([{ entityId: appointmentId, actorType: "system" }]);
  });

  it("o de 2 horas antes só lembra: não muda nada nem pergunta", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const { id } = await bookFor(business);
    await adminDb.reminder.updateMany({
      where: { appointmentId: id, minutesBefore: 24 * 60 },
      data: { status: "skipped" },
    });
    await processEvents(tenantId, addMinutes(at("10:00"), -120));
    expect(await adminDb.appointment.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "confirmed",
    });
    expect((await conversationOf(tenantId)).state).toEqual({});
  });

  it("a Meta avisa depois que ele não chegou: o horário não fica à espera de resposta", async () => {
    const { tenantId, channel, appointmentId, statusNow } = await createAsked();
    const [reminder] = await historyOf(tenantId);
    const failed = { id: "wamid.1", status: "failed", key: reminder?.id, code: 131026 };
    await deliver(statusWebhook(channel.externalId, failed));
    await processEvents(tenantId, addMinutes(DAY_BEFORE, 1));
    expect(await statusNow()).toBe("confirmed");
    // Ninguém confirmou presença: a auditoria não pode dizer que sim.
    const audit = await adminDb.auditLog.findMany({
      where: { tenantId, entityId: appointmentId },
      orderBy: { id: "asc" },
    });
    expect(audit.map(({ action, actorType }) => [action, actorType]).slice(-2)).toEqual([
      ["attendance_requested", "system"],
      ["attendance_request_failed", "system"],
    ]);
  });

  it("mas, se outro lembrete já chegou, a pergunta dele continua valendo", async () => {
    const { tenantId, channel, appointmentId, statusNow } = await createAsked();
    await adminDb.reminder.create({
      data: { tenantId, appointmentId, minutesBefore: 48 * 60, dueAt: NOW, status: "sent" },
    });
    const [reminder] = await historyOf(tenantId);
    const failed = { id: "wamid.1", status: "failed", key: reminder?.id, code: 131026 };
    await deliver(statusWebhook(channel.externalId, failed));
    await processEvents(tenantId, addMinutes(DAY_BEFORE, 1));
    expect(await statusNow()).toBe("pending_confirmation");
  });

  it("cancelar enquanto o worker anota o envio não trava nenhum dos dois", async () => {
    const business = await createOpenBusiness();
    const { tenantId, professional } = business;
    const { id: appointmentId } = await bookFor(business);
    const both: Promise<unknown>[] = [];
    await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT app.lock_agenda(${professional.id}::uuid)`;
      both.push(processEvents(tenantId, DAY_BEFORE));
      await untilQueuedFor(professional.id);
      const change = { tenantId, appointmentId, actor: staffActor(), authorize: allowed };
      const cancelling = cancelAppointment(change, DAY_BEFORE);
      both.push(cancelling);
      // Pode terminar já, ou ficar atrás do worker: o que não pode é um esperar pelo outro.
      await Promise.race([cancelling.catch(() => undefined), untilBlocking(tx, 2)]);
    });
    const outcomes = await Promise.allSettled(both);
    expect(outcomes.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "cancelled" }]);
    // O da véspera saiu na primeira tentativa; o outro ainda nem venceu.
    const reminders = await storedEvents(tenantId, "reminder.due");
    expect(reminders.map(({ status, attempts }) => [status, attempts]).sort()).toEqual([
      ["done", 1],
      ["pending", 0],
    ]);
  });

  it("confirmar muda a situação, uma vez só, com auditoria", async () => {
    const { tenantId, appointmentId, customer, statusNow } = await createAsked();
    const change = {
      tenantId,
      appointmentId,
      actor: customerActor(customer.id),
      authorize: allowed,
    };
    await confirmAttendance(change, DAY_BEFORE);
    await confirmAttendance(change, DAY_BEFORE);
    expect(await statusNow()).toBe("confirmed");
    const audit = await adminDb.auditLog.findMany({
      where: { tenantId, action: "attendance_confirmed" },
    });
    expect(audit).toMatchObject([
      {
        actorType: "customer",
        actorId: customer.id,
        before: { status: "pending_confirmation" },
        after: { status: "confirmed" },
      },
    ]);
  });

  it("não confirma o que já começou ou foi cancelado", async () => {
    const { tenantId, appointmentId } = await createAsked();
    const change = { tenantId, appointmentId, actor: customerActor(), authorize: allowed };
    await expect(confirmAttendance(change, at("10:00"))).rejects.toThrow(AppointmentNotActiveError);
    await cancelAppointment(change, DAY_BEFORE);
    await expect(confirmAttendance(change, DAY_BEFORE)).rejects.toThrow(AppointmentNotActiveError);
  });

  it("não sai para quem pediu silêncio", async () => {
    const business = await createOpenBusiness();
    await bookFor(business);
    await optOut(business);
    expect(await processEvents(business.tenantId, DAY_BEFORE)).toEqual([]);
  });
});

describe("oferta da lista de espera", () => {
  const window = { professionalId: null, from: at("10:00"), until: at("10:30") };

  /** Alguém espera pelo horário das 10:00, que está tomado por outra pessoa. */
  async function createWaiting(settings: { quietFromMinute?: number; quietUntilMinute?: number }) {
    const business = await createOpenBusiness({ settings });
    const { tenantId, service, customer } = business;
    const occupant = await createCustomer(tenantId);
    const taken = await bookFor(business, { customer: { id: occupant.id } });
    const entryId = await joinWaitlist(
      {
        ...window,
        tenantId,
        actor: customerActor(),
        serviceId: service.id,
        customer: { id: customer.id },
      },
      newRequest(),
      NOW,
    );
    const release = (now = NOW) =>
      cancelAppointment(
        { tenantId, appointmentId: taken.id, actor: customerActor(), authorize: allowed },
        now,
      );
    const entry = () => adminDb.waitlistEntry.findUniqueOrThrow({ where: { id: entryId } });
    const offer = () => adminDb.waitlistOffer.findFirstOrThrow({ where: { entryId } });
    return { ...business, release, entry, offer };
  }

  it("entra no histórico como pergunta, com o preço e o prazo que foram ditos", async () => {
    const { tenantId, release, offer } = await createWaiting({});
    await release();
    const [message] = await processEvents(tenantId);
    const { id: offerId, expiresAt } = await offer();
    expect(message?.content).toMatchObject({ kind: "waitlist_offer", priceCents: 50_00 });
    expect(readState((await conversationOf(tenantId)).state).pending).toMatchObject({
      kind: "offer",
      offerId,
      expiresAt,
      priceCents: 50_00,
    });
  });

  it("de madrugada espera o silêncio acabar", async () => {
    const quiet = { quietFromMinute: 22 * 60, quietUntilMinute: 8 * 60 };
    const { tenantId, release, entry } = await createWaiting(quiet);
    const lateNight = at("23:30", "2027-03-02");
    await release(lateNight);
    expect(await processEvents(tenantId, lateNight)).toEqual([]);
    expect(await entry()).toMatchObject({ status: "waiting" });

    const morning = at("08:00", "2027-03-03");
    expect(await processEvents(tenantId, addMinutes(morning, -1))).toEqual([]);
    expect(await processEvents(tenantId, morning)).toMatchObject([
      { content: { kind: "waitlist_offer", expiresAt: addMinutes(morning, 30) } },
    ]);
  });

  it("quem pediu silêncio não entra na lista: não haveria como avisar", async () => {
    const business = await createOpenBusiness();
    const { tenantId, service, customer } = business;
    await bookFor(business);
    await optOut(business);
    const wait = joinWaitlist(
      {
        ...window,
        tenantId,
        actor: customerActor(),
        serviceId: service.id,
        customer: { id: customer.id },
      },
      newRequest(),
      NOW,
    );
    await expect(wait).rejects.toThrow(CustomerUnreachableError);
  });

  it("a Meta avisa depois que não há WhatsApp no número: a pessoa sai da lista", async () => {
    const { tenantId, channel, release, entry, offer } = await createWaiting({});
    await release();
    const [message] = await processEvents(tenantId);
    expect((await offer()).notifiedAt).toEqual(NOW);

    const failed = { id: "wamid.1", status: "failed", key: message?.idempotencyKey, code: 131026 };
    await deliver(statusWebhook(channel.externalId, failed));
    await processEvents(tenantId, addMinutes(NOW, 1));
    expect(await offer()).toMatchObject({ notifiedAt: null });
    expect(await entry()).toMatchObject({ status: "cancelled" });
    expect(await historyOf(tenantId)).toMatchObject([
      { status: "failed", errorCode: "meta_131026" },
    ]);
  });
});

describe("aviso de entrega", () => {
  /** Um aviso já enviado, com a chave que foi ao provedor. */
  async function createSent() {
    const business = await createOpenBusiness();
    const { tenantId, channel } = business;
    await bookFor(business, { actor: staffActor() });
    const [message] = await processEvents(tenantId);
    const key = message?.idempotencyKey ?? "";
    const report = (...reported: { status: string; code?: number }[]) =>
      deliver(
        statusWebhook(
          channel.externalId,
          ...reported.map((update) => ({ id: "wamid.1", key, at: NOW, ...update })),
        ),
      );
    const messageNow = () => adminDb.message.findUniqueOrThrow({ where: { id: key } });
    return { ...business, key, report, messageNow, text: textOf(message?.content) };
  }

  it("chega fora de ordem e repetido: a situação só avança", async () => {
    const { report, messageNow } = await createSent();
    expect(await messageNow()).toMatchObject({ status: "sent" });
    await report({ status: "delivered" });
    expect(await messageNow()).toMatchObject({ status: "delivered" });
    await report({ status: "read" }, { status: "delivered" }, { status: "sent" });
    expect(await messageNow()).toMatchObject({ status: "read" });
  });

  it("de falha marca a mensagem, uma vez, com o código e sem o telefone", async () => {
    const { tenantId, report, messageNow } = await createSent();
    await report({ status: "failed", code: 131047 });
    await report({ status: "failed", code: 131047 });
    await processEvents(tenantId, addMinutes(NOW, 1));
    expect(await messageNow()).toMatchObject({ status: "failed", errorCode: "meta_131047" });
    expect(
      await adminDb.outboxEvent.findMany({ where: { tenantId, type: "delivery.failed" } }),
    ).toMatchObject([{ status: "done", payload: { code: "meta_131047", unreachable: false } }]);
  });

  it("chega antes de o worker anotar o envio: a mensagem não sai de novo", async () => {
    const business = await createOpenBusiness();
    const { tenantId, channel } = business;
    await bookFor(business, { actor: staffActor() });
    // O worker mandou e morreu: o evento ficou no meio, e a Meta contou que saiu.
    const event = await adminDb.outboxEvent.findFirstOrThrow({
      where: { tenantId, type: "appointment.changed" },
    });
    await adminDb.outboxEvent.update({
      where: { id: event.id },
      data: { status: "processing", attempts: 1, availableAt: NOW },
    });
    await deliver(
      statusWebhook(channel.externalId, { id: "wamid.1", status: "sent", key: event.id }),
    );
    expect(await processEvents(tenantId)).toEqual([]);
    expect(await adminDb.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({
      status: "done",
    });
    expect(await historyOf(tenantId)).toMatchObject([{ id: event.id, status: "sent" }]);
  });

  it("de uma resposta, chega antes de a chamada de envio voltar: ela continua entregue", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.write("oi");
    const send = async ({ idempotencyKey: key }: OutboundMessage) => {
      const delivered = { id: "wamid.1", status: "delivered", key };
      await deliver(statusWebhook(business.channel.externalId, delivered));
      return { externalId: "wamid.1" };
    };
    await chat.receive({ resolveProvider: () => ({ name: "fake", send }) });
    expect((await chat.stored()).messages.at(-1)).toMatchObject({
      status: "delivered",
      externalId: "wamid.1",
      sentAt: chat.now(),
    });
  });

  it.each(["não é um ID", "0190f0c0-0000-7000-8000-000000000000", undefined])(
    "de uma mensagem que não é nossa (%s) não muda nada",
    async (key) => {
      const { tenantId, channel } = await createOpenBusiness();
      const update = { id: "wamid.1", status: "delivered", key };
      expect((await deliver(statusWebhook(channel.externalId, update))).status).toBe(200);
      expect(await historyOf(tenantId)).toEqual([]);
    },
  );
});
