import { addMilliseconds } from "date-fns";
import type { AppointmentChangeKind } from "@/server/modules/messaging/provider";
import { wordingOf } from "@/server/modules/messaging/wording";
import { EVENTS } from "@/server/modules/outbox/events";
import {
  MAX_RETRY_MS,
  type Delivery,
  type ReceivedEvent,
} from "@/server/modules/outbox/process-event";
import { ACTIVE } from "@/server/modules/scheduling/appointments";
import { withTenant, type TenantDb } from "@/server/platform/db";
import type { Desk } from "./flow";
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
  const message = {
    conversationId: conversation.id,
    direction: "outbound",
    status: "sent",
    authorType: "system",
    body: wordingOf(content).text,
    externalId,
    sentAt,
    createdAt: sentAt,
  } as const;
  await db.message.upsert({
    where: { tenantId_id: { tenantId, id } },
    create: { ...message, id, tenantId },
    // Não tinha chegado, e alguém mandou de novo: no histórico, é o mesmo aviso.
    update: { ...message, errorCode: null },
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

/**
 * Um aviso que a pessoa pode já ter lido sem a conversa saber: está saindo agora, ou saiu e o
 * worker morreu antes de anotar. O "sim" dela talvez seja para ele.
 */
export const isNoticeOnTheWay = (
  tenantId: string,
  conversationId: string,
  now: Date,
): Promise<boolean> =>
  withTenant(tenantId, async (db) => {
    // O prazo poupa de ler os lembretes futuros: quem está em curso volta antes dele.
    const found = await db.$queryRaw<unknown[]>`
      SELECT 1
      FROM outbox_events event
      JOIN conversations conversation ON conversation.id = ${conversationId}::uuid
      WHERE event.tenant_id = ${tenantId}::uuid
        AND event.type IN ('reminder.due', 'waitlist.offered', 'appointment.changed')
        AND (event.status = 'processing' OR (event.status = 'pending' AND event.sent_at IS NOT NULL))
        AND event.available_at <= ${addMilliseconds(now, MAX_RETRY_MS)}::timestamptz
        AND conversation.customer_id = COALESCE(
          (SELECT customer_id FROM appointments
           WHERE id = (event.payload->>'appointmentId')::uuid),
          (SELECT appointment.customer_id FROM reminders reminder
           JOIN appointments appointment ON appointment.id = reminder.appointment_id
           WHERE reminder.id = (event.payload->>'reminderId')::uuid),
          (SELECT entry.customer_id FROM waitlist_offers offer
           JOIN waitlist_entries entry ON entry.id = offer.entry_id
           WHERE offer.id = (event.payload->>'offerId')::uuid)
        )
      LIMIT 1`;
    return found.length > 0;
  });

/** Um aviso que a pessoa leu. */
export interface ReadNotice {
  /** O que ele contou que a equipe fez. Nulo no lembrete e na vaga. */
  change: AppointmentChangeKind | null;
  /** Depois dele, ela já marcou outro horário. */
  isSettled: boolean;
}

/** O aviso que uma mensagem foi, ou nulo se ela é parte da conversa. */
export const readNotice = (
  { tenantId, customer, now }: Desk,
  messageId: string,
): Promise<ReadNotice | null> =>
  withTenant(tenantId, async (db) => {
    const event = await db.outboxEvent.findFirst({
      where: { tenantId, id: messageId },
      select: { type: true, payload: true, createdAt: true },
    });
    if (!event || event.type === "message.queued") return null;
    const { data } = EVENTS["appointment.changed"].safeParse(event.payload);
    if (!data) return { change: null, isSettled: false };
    const newer = await db.appointment.count({
      where: {
        tenantId,
        customerId: customer.id,
        id: { not: data.appointmentId },
        status: { in: ACTIVE },
        startsAt: { gt: now },
        createdAt: { gt: event.createdAt },
      },
    });
    return { change: data.change, isSettled: newer > 0 };
  });
