import { isDeepStrictEqual } from "node:util";
import { addHours } from "date-fns";
import { SYSTEM } from "@/server/modules/audit/record-audit";
import type { Interpret } from "@/server/modules/ai/interpreter";
import type { ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { ANSWER_HOURS } from "./flow";
import { handOver, returnToBot } from "./handoff";
import { isNoticeOnTheWay } from "./notices";
import { lockConversation } from "./open-conversation";
import { openTurn, type Turn } from "./open-turn";
import { queueMessage } from "./outgoing";
import { respond, type Outcome } from "./respond";
import { writeState, type ConversationState } from "./state";

type MessageReceived = ReceivedEvent<{ conversationId: string }>;

/** Alguém mexeu na conversa enquanto a resposta era montada: ela pode não valer mais. */
class ConversationChangedError extends Error {
  override readonly name = "ConversationChangedError";
}

/** Um aviso está saindo para esta pessoa. Em instantes a conversa saberá o que ele perguntou. */
class NoticeOnTheWayError extends Error {
  override readonly name = "NoticeOnTheWayError";
}

/**
 * Um turno da conversa: lê o que o cliente escreveu, decide e devolve o que gravar.
 *
 * Decidir pode levar segundos, por causa da IA, e por isso fica fora de transação. O outbox
 * garante um turno por vez em cada conversa. O que mais pode mexer nela no meio (a equipe, um
 * aviso que acabou de sair) é conferido na hora de gravar.
 */
export const createTurn =
  (interpret: Interpret | null) =>
  async ({ tenantId, payload, now }: MessageReceived) => {
    // Antes de ler: o que ela escreveu até aqui não responde a um aviso que ainda vai sair.
    const { conversationId } = payload;
    if (await isNoticeOnTheWay(tenantId, conversationId, now)) throw new NoticeOnTheWayError();
    const turn = await openTurn(tenantId, conversationId, now);
    if (!turn) return async () => {};
    return respond(turn, interpret, (db, outcome) => conclude(db, turn, outcome));
  };

async function conclude(db: TenantDb, turn: Turn, outcome: Outcome): Promise<void> {
  const { desk, unread, conversation: before } = turn;
  const { tenantId, now } = desk;
  const { text, next, handoff, returnsToBot, missed } = outcome;
  const current = await lockConversation(db, tenantId, before.id);
  const { count: stillUnread } = await db.message.updateMany({
    where: { tenantId, id: { in: unread.map(({ id }) => id) }, handledAt: null },
    data: { handledAt: now },
  });
  const hasChanged =
    current.status !== before.status ||
    current.customerId !== before.customerId ||
    !isDeepStrictEqual(current.state, before.state) ||
    // A equipe assumiu, resolveu e devolveu.
    stillUnread < unread.length;
  // Se a resposta acompanha uma mudança na agenda, ela também se desfaz.
  if (hasChanged) throw new ConversationChangedError();
  if (text === null) return;

  // Antes do estado novo: devolver ao robô esvazia o antigo.
  if (returnsToBot) await returnToBot(db, current, SYSTEM);
  const { id: conversationId } = current;
  const author = SYSTEM;
  const messageId = await queueMessage(db, { tenantId, conversationId, text, author }, now);
  const state = stateAfter(next, messageId);
  await db.conversation.update({
    where: { tenantId_id: { tenantId, id: conversationId } },
    data: {
      ...(state && { state: writeState(state), stateExpiresAt: addHours(now, ANSWER_HOURS) }),
      consecutiveMisses: missed ? { increment: 1 } : 0,
    },
  });
  if (handoff) await handOver(db, current, handoff, now);
}

/** Uma pergunta de sim ou não passa a apontar para a mensagem que a faz. */
const stateAfter = (next: Outcome["next"], messageId: string): ConversationState | undefined => {
  if (!next) return undefined;
  const { question, ...rest } = next;
  return { ...rest, pending: question && { ...question, messageId } };
};

/** Não deu para responder, por mais que se tentasse: alguém da equipe precisa ver. */
export async function giveUp(
  db: TenantDb,
  { tenantId, payload, now }: MessageReceived,
): Promise<void> {
  const conversation = await lockConversation(db, tenantId, payload.conversationId);
  if (conversation.status !== "automated") return;
  await handOver(db, conversation, { reason: "turn_failed" }, now);
}
