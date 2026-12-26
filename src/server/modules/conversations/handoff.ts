import type { ConversationCategory, ConversationPriority } from "@/generated/prisma/enums";
import { recordAudit, SYSTEM, type Actor } from "@/server/modules/audit/record-audit";
import type { TenantDb } from "@/server/platform/db";
import type { Conversation } from "./open-conversation";

/** Por que o robô parou. Vai para a auditoria: é código, não o que o cliente escreveu. */
export const HANDOFF_REASONS = [
  "requested",
  "sensitive",
  "not_automated",
  "low_confidence",
  "not_understood",
  "invalid_output",
  "too_many_replies",
  "turn_failed",
  "delivery_failed",
] as const;

export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export interface Handoff {
  reason: HandoffReason;
  category?: ConversationCategory;
  priority?: ConversationPriority;
  /** O que a IA responderia. Fica para a equipe revisar, e só sai se alguém mandar. */
  draft?: string;
}

/** Passa a conversa para a equipe. Quem chama já a travou. */
export async function handOver(
  db: TenantDb,
  { tenantId, id: conversationId }: Conversation,
  { reason, category, priority, draft }: Handoff,
  now: Date,
): Promise<void> {
  await db.conversation.update({
    where: { tenantId_id: { tenantId, id: conversationId } },
    data: { status: "waiting_human", category, priority, consecutiveMisses: 0 },
  });
  await discardDrafts(db, tenantId, conversationId);
  const body = draft?.trim();
  if (body) {
    await db.message.create({
      data: {
        tenantId,
        conversationId,
        direction: "outbound",
        status: "draft",
        authorType: "ai",
        body,
        createdAt: now,
      },
    });
  }
  await recordAudit(db, tenantId, SYSTEM, {
    entityType: "conversation",
    entityId: conversationId,
    action: "handed_over",
    after: { reason, category, priority },
  });
}

/** O robô volta a responder, do zero. Pediu o cliente, com MENU, ou a equipe. */
export async function returnToBot(
  db: TenantDb,
  { tenantId, id, status, assignedToId }: Conversation,
  actor: Actor,
): Promise<void> {
  const after = { status: "automated", assignedToId: null } as const;
  await db.conversation.update({
    where: { tenantId_id: { tenantId, id } },
    data: { ...after, state: {}, consecutiveMisses: 0 },
  });
  await discardDrafts(db, tenantId, id);
  await recordAudit(db, tenantId, actor, {
    entityType: "conversation",
    entityId: id,
    action: "returned_to_bot",
    before: { status, assignedToId },
    after,
  });
}

/**
 * A sugestão da IA, enquanto serve: ela responde ao que o cliente disse até ali, e depois disso
 * engana. O turno que a grava marca com a mesma hora as mensagens que levou em conta.
 */
export async function findDraft(
  db: TenantDb,
  tenantId: string,
  conversationId: string,
): Promise<{ id: string; text: string } | null> {
  const mine = { tenantId, conversationId };
  const draft = await db.message.findFirst({
    where: { ...mine, status: "draft" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, body: true, createdAt: true },
  });
  if (!draft?.body) return null;
  const { id, body: text, createdAt } = draft;
  const ignored = await db.message.count({
    where: {
      ...mine,
      direction: "inbound",
      OR: [{ handledAt: null }, { handledAt: { gt: createdAt } }],
    },
  });
  return ignored === 0 ? { id, text } : null;
}

export const discardDrafts = (db: TenantDb, tenantId: string, conversationId: string) =>
  db.message.updateMany({
    where: { tenantId, conversationId, status: "draft" },
    data: { status: "discarded" },
  });
