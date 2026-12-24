import { wordingOf } from "@/server/modules/messaging/wording";
import type { Delivery, ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { lockOpenConversation } from "./open-conversation";
import { readState, writeState, type Pending } from "./state";

// O que o negócio manda por conta própria (lembrete, vaga, mudança de horário) entra no
// histórico da conversa: sem isto, a equipe leria um "sim" sem saber a quê, e o robô também.

export async function recordReminder(
  db: TenantDb,
  event: ReceivedEvent<{ reminderId: string }>,
  delivery: Delivery,
): Promise<void> {
  const { appointment } = await db.reminder.findFirstOrThrow({
    where: { tenantId: event.tenantId, id: event.payload.reminderId },
    select: { appointment: { select: { id: true, customerId: true, startsAt: true } } },
  });
  const { id: appointmentId, customerId, startsAt } = appointment;
  const content = delivery.draft?.content;
  const asks = content?.kind === "appointment_reminder" && content.asksForConfirmation;
  await recordNotice(
    db,
    event,
    delivery,
    customerId,
    asks && { kind: "attendance", messageId: event.id, expiresAt: startsAt, appointmentId },
  );
}

export async function recordOffer(
  db: TenantDb,
  event: ReceivedEvent<{ offerId: string }>,
  delivery: Delivery,
): Promise<void> {
  const { offerId } = event.payload;
  const { entry } = await db.waitlistOffer.findFirstOrThrow({
    where: { tenantId: event.tenantId, id: offerId },
    select: { entry: { select: { customerId: true } } },
  });
  const content = delivery.draft?.content;
  await recordNotice(
    db,
    event,
    delivery,
    entry.customerId,
    content?.kind === "waitlist_offer" && {
      kind: "offer",
      messageId: event.id,
      expiresAt: content.expiresAt,
      offerId,
      priceCents: content.priceCents,
    },
  );
}

export async function recordChange(
  db: TenantDb,
  event: ReceivedEvent<{ appointmentId: string }>,
  delivery: Delivery,
): Promise<void> {
  const { tenantId, payload } = event;
  const { customerId } = await db.appointment.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: payload.appointmentId } },
    select: { customerId: true },
  });
  await recordNotice(db, event, delivery, customerId, false);
}

/** Se o aviso faz uma pergunta, é a ela que o próximo "sim" responde. */
async function recordNotice(
  db: TenantDb,
  { id, tenantId }: ReceivedEvent<unknown>,
  { draft, externalId, sentAt }: Delivery,
  customerId: string,
  question: Pending | false,
): Promise<void> {
  if (!draft) return;
  const { channelId, content } = draft;
  if (content.kind === "text" || content.kind === "verification_code") return;

  const conversation = await lockOpenConversation(db, { tenantId, channelId, customerId });
  await db.message.create({
    data: {
      id,
      tenantId,
      conversationId: conversation.id,
      direction: "outbound",
      status: "sent",
      authorType: "system",
      body: wordingOf(content).text,
      externalId,
      sentAt,
      createdAt: sentAt,
    },
  });
  await db.conversation.update({
    where: { tenantId_id: { tenantId, id: conversation.id } },
    data: {
      lastMessageAt: sentAt,
      // O que a pessoa estava marcando não se perde: volta depois da resposta.
      ...(question && {
        state: writeState({ ...readState(conversation.state), pending: question }),
      }),
    },
  });
}
