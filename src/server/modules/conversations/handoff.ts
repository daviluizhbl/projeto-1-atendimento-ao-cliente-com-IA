import type { ConversationCategory, ConversationPriority } from "@/generated/prisma/enums";
import { recordAudit, SYSTEM } from "@/server/modules/audit/record-audit";
import type { TenantDb } from "@/server/platform/db";
import type { Conversation } from "./open-conversation";

export interface Handoff {
  /** Por que o robô parou. Vai para a auditoria: é código, não o que o cliente escreveu. */
  reason:
    | "requested"
    | "sensitive"
    | "not_automated"
    | "low_confidence"
    | "not_understood"
    | "invalid_output"
    | "too_many_replies"
    | "turn_failed"
    | "delivery_failed";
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
  if (draft) {
    await db.message.create({
      data: {
        tenantId,
        conversationId,
        direction: "outbound",
        status: "draft",
        authorType: "ai",
        body: draft,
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

/** Um rascunho responde ao que o cliente disse naquele momento. Depois disso, engana. */
export const discardDrafts = (db: TenantDb, tenantId: string, conversationId: string) =>
  db.message.updateMany({
    where: { tenantId, conversationId, status: "draft" },
    data: { status: "discarded" },
  });
