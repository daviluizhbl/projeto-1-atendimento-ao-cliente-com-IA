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

/** Um rascunho responde ao que o cliente disse naquele momento. Depois disso, engana. */
export const discardDrafts = (db: TenantDb, tenantId: string, conversationId: string) =>
  db.message.updateMany({
    where: { tenantId, conversationId, status: "draft" },
    data: { status: "discarded" },
  });
