import { addHours } from "date-fns";
import type { ActorType, ConversationStatus, MessageStatus } from "@/generated/prisma/enums";
import { clip } from "@/lib/plain-text";
import type { Actor } from "@/server/modules/audit/record-audit";
import { MAX_TEXT } from "@/server/modules/messaging/provider";
import { findDestination, type Draft } from "@/server/modules/messaging/send-message";
import { publish } from "@/server/modules/outbox/events";
import type {
  Delivery,
  DeliveryFailure,
  ReceivedEvent,
} from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { ANSWER_HOURS } from "./flow";
import { handOver } from "./handoff";
import { lockConversation } from "./open-conversation";

interface OutgoingText {
  tenantId: string;
  conversationId: string;
  text: string;
  author: Actor;
}

/** Grava uma resposta e a põe na fila. Quem chama já travou a conversa. */
export async function queueMessage(
  db: TenantDb,
  { tenantId, conversationId, text, author }: OutgoingText,
  now: Date,
): Promise<string> {
  const { id } = await db.message.create({
    data: {
      tenantId,
      conversationId,
      direction: "outbound",
      status: "queued",
      authorType: author.type,
      authorId: author.id,
      body: clip(text, MAX_TEXT),
      createdAt: now,
    },
    select: { id: true },
  });
  await db.conversation.update({
    where: { tenantId_id: { tenantId, id: conversationId } },
    data: { lastMessageAt: now },
  });
  await publishQueued(db, tenantId, conversationId, id);
  return id;
}

/**
 * O evento leva o ID da mensagem: é a chave que vai ao provedor e volta no aviso de entrega.
 * As de uma conversa saem uma por vez, na ordem.
 */
export const publishQueued = (
  db: TenantDb,
  tenantId: string,
  conversationId: string,
  messageId: string,
): Promise<void> =>
  publish(db, tenantId, [
    {
      id: messageId,
      type: "message.queued",
      payload: { messageId },
      subject: messageId,
      orderingKey: `out:${conversationId}`,
    },
  ]);

type QueuedMessage = ReceivedEvent<{ messageId: string }>;

/**
 * Nulo se a mensagem foi descartada na fila, se não há mais por onde mandá-la ou se alguém
 * reenviou uma que já não responde a nada.
 */
export async function composeMessage(
  db: TenantDb,
  { tenantId, payload, now }: QueuedMessage,
): Promise<Draft | null> {
  const message = await db.message.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: payload.messageId } },
    select: {
      tenantId: true,
      conversationId: true,
      status: true,
      authorType: true,
      body: true,
      createdAt: true,
      conversation: {
        select: {
          status: true,
          channelId: true,
          customer: { select: { phone: true, whatsappUserId: true } },
          tenant: { select: { status: true } },
        },
      },
    },
  });
  const { status, body, conversation } = message;
  const { channelId, customer, tenant } = conversation;
  const isDue =
    status === "queued" || (status === "failed" && (await isLastWord(db, message, now)));
  if (!isDue || body === null || tenant.status !== "active") return null;
  const destination = await findDestination(db, tenantId, customer, channelId);
  return destination && { ...destination, content: { kind: "text", text: body } };
}

/** O que os dois lados disseram, ou que já está saindo. */
const SAID: MessageStatus[] = ["received", "queued", "sent", "delivered", "read"];

interface FailedMessage {
  tenantId: string;
  conversationId: string;
  authorType: ActorType;
  createdAt: Date;
  conversation: { status: ConversationStatus };
}

/**
 * Se uma resposta que falhou ainda é a última palavra. Depois de outra mensagem, ela responderia
 * a um assunto que já passou. E a do robô envelhece sozinha: os horários que ela lista mudam, e
 * ele mesmo esquece o que perguntou.
 */
async function isLastWord(
  db: TenantDb,
  { tenantId, conversationId, authorType, createdAt, conversation }: FailedMessage,
  now: Date,
): Promise<boolean> {
  if (conversation.status === "closed") return false;
  if (authorType === "system" && addHours(createdAt, ANSWER_HOURS) <= now) return false;
  const newer = await db.message.findFirst({
    where: { tenantId, conversationId, status: { in: SAID }, createdAt: { gt: createdAt } },
    select: { id: true },
  });
  return newer === null;
}

export async function settleMessage(
  db: TenantDb,
  event: QueuedMessage,
  delivery: Delivery | null,
): Promise<void> {
  if (!delivery) return failMessage(db, event, { code: "channel_off" });
  const { tenantId, payload } = event;
  const { messageId: id } = payload;
  const { sentAt, externalId } = delivery;
  const sent = { sentAt, externalId, errorCode: null };
  // Sem texto: os dados do cliente foram apagados enquanto ela saía, e o ID traria o telefone.
  const message = { tenantId, id, body: { not: null } };
  // Uma gravação só: a segunda travaria também a conversa, que deve vir antes da mensagem.
  const { count } = await db.message.updateMany({
    where: { ...message, status: { in: ["queued", "failed", "discarded"] } },
    data: { ...sent, status: "sent" },
  });
  // O aviso de entrega chegou antes de nós: entregue não volta a ser enviada.
  if (count === 0) await db.message.updateMany({ where: message, data: sent });
}

/** A resposta não saiu ou não chegou. Se quem respondia era o robô, a equipe precisa ver. */
export async function failMessage(
  db: TenantDb,
  { tenantId, payload: { messageId: id }, now }: QueuedMessage,
  { code }: Pick<DeliveryFailure, "code">,
): Promise<void> {
  const { conversationId } = await db.message.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: { conversationId: true },
  });
  const conversation = await lockConversation(db, tenantId, conversationId);
  const wasExpected = await markFailed(db, tenantId, id, code);
  if (!wasExpected || conversation.status !== "automated") return;
  await handOver(db, conversation, { reason: "delivery_failed" }, now);
}

/**
 * Vale para a resposta de uma conversa e para o aviso que entrou no histórico. Devolve falso
 * se ninguém mais a esperava: já tinha falhado ou sido descartada.
 */
export async function markFailed(
  db: TenantDb,
  tenantId: string,
  id: string,
  errorCode: string,
): Promise<boolean> {
  const { count } = await db.message.updateMany({
    where: { tenantId, id, status: { in: ["queued", "sent"] } },
    data: { status: "failed", errorCode },
  });
  return count > 0;
}
