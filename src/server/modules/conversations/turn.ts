import { isDeepStrictEqual } from "node:util";
import { addHours } from "date-fns";
import { recordAudit, SYSTEM } from "@/server/modules/audit/record-audit";
import type { Interpret } from "@/server/modules/ai/interpreter";
import type { ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { ANSWER_HOURS } from "./flow";
import { discardDrafts, handOver } from "./handoff";
import { lockConversation, type Conversation } from "./open-conversation";
import { openTurn, type Turn } from "./open-turn";
import { queueMessage } from "./outgoing";
import { respond, type Outcome } from "./respond";
import { readState, writeState, type ConversationState } from "./state";

type MessageReceived = ReceivedEvent<{ conversationId: string }>;

/** Alguém mexeu na conversa enquanto a resposta era montada: ela pode não valer mais. */
class ConversationChangedError extends Error {
  override readonly name = "ConversationChangedError";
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
    const turn = await openTurn(tenantId, payload.conversationId, now);
    const outcome = turn && (await respond(turn, interpret));
    return async (db: TenantDb): Promise<void> => {
      if (turn && outcome) await conclude(db, turn, outcome);
    };
  };

async function conclude(db: TenantDb, turn: Turn, outcome: Outcome): Promise<void> {
  const { desk, unread, conversation: before } = turn;
  const { tenantId, now } = desk;
  const { text, next, handoff, returnsToBot, missed, isDone } = outcome;
  const current = await lockConversation(db, tenantId, before.id);
  const hasChanged =
    current.status !== before.status || !isDeepStrictEqual(current.state, before.state);
  // Com a agenda já mudada não se recomeça: o cliente precisa saber que deu certo.
  if (hasChanged && !isDone) throw new ConversationChangedError();

  await db.message.updateMany({
    where: { tenantId, id: { in: unread.map(({ id }) => id) } },
    data: { handledAt: now },
  });
  if (text === null) return;

  const { id: conversationId } = current;
  const author = SYSTEM;
  const messageId = await queueMessage(db, { tenantId, conversationId, text, author }, now);
  const state = hasChanged
    ? { pending: readState(current.state).pending }
    : stateAfter(next, messageId);
  await db.conversation.update({
    where: { tenantId_id: { tenantId, id: conversationId } },
    data: {
      ...(state && { state: writeState(state), stateExpiresAt: addHours(now, ANSWER_HOURS) }),
      consecutiveMisses: missed ? { increment: 1 } : 0,
    },
  });
  if (handoff) await handOver(db, current, handoff, now);
  if (returnsToBot) await returnToBot(db, current);
}

/** Uma pergunta de sim ou não passa a apontar para a mensagem que a faz. */
const stateAfter = (next: Outcome["next"], messageId: string): ConversationState | undefined => {
  if (!next) return undefined;
  const { question, ...rest } = next;
  return { ...rest, pending: question && { ...question, messageId } };
};

/** O cliente preferiu o menu a esperar a equipe. */
async function returnToBot(db: TenantDb, { tenantId, id, status }: Conversation): Promise<void> {
  await db.conversation.update({
    where: { tenantId_id: { tenantId, id } },
    data: { status: "automated" },
  });
  await discardDrafts(db, tenantId, id);
  await recordAudit(db, tenantId, SYSTEM, {
    entityType: "conversation",
    entityId: id,
    action: "returned_to_bot",
    before: { status },
    after: { status: "automated" },
  });
}

/** Não deu para responder, por mais que se tentasse: alguém da equipe precisa ver. */
export async function giveUp(
  db: TenantDb,
  { tenantId, payload, now }: MessageReceived,
): Promise<void> {
  const conversation = await lockConversation(db, tenantId, payload.conversationId);
  if (conversation.status !== "automated") return;
  await handOver(db, conversation, { reason: "turn_failed" }, now);
}
