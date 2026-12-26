import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { canAttend } from "@/server/modules/auth/permissions";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { ForbiddenError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import { ConversationClosedError, ReplyWindowClosedError, UnseenMessageError } from "./errors";
import { discardDrafts, findDraft, returnToBot } from "./handoff";
import { findLastReceivedId, findReplyDeadline } from "./inbox";
import { lockConversation, type Conversation } from "./open-conversation";
import { queueMessage } from "./outgoing";

// O que a equipe faz com uma conversa. Vale com a IA desligada ou fora do ar.

interface Target {
  tenantId: string;
  conversationId: string;
  actor: Actor;
}

/** Quem está agindo e a última mensagem do cliente que tinha na tela. */
interface SeenTarget extends Target {
  lastReceivedId: string | null;
}

/** Passa a cuidar da conversa: o robô para de responder. */
export const takeConversation = ({ actor, ...target }: Target): Promise<void> =>
  withTenant(target.tenantId, async (db) => {
    await lockAttendant(db, target.tenantId, actor);
    await assign(db, await lockOpen(db, target), actor);
  });

/** Devolve ao robô, que só responde ao que vier depois: o que já chegou, uma pessoa viu. */
export const releaseConversation = (
  { actor, ...target }: SeenTarget,
  now = new Date(),
): Promise<void> =>
  withTenant(target.tenantId, async (db) => {
    const conversation = await lockSeen(db, target);
    // Já é dele: devolver de novo apagaria o que o cliente está marcando.
    if (conversation.status === "automated") return;
    await returnToBot(db, conversation, actor);
    const { tenantId, conversationId } = target;
    await db.message.updateMany({
      where: { tenantId, conversationId, direction: "inbound", handledAt: null },
      data: { handledAt: now },
    });
  });

/** Encerra. Se o cliente escrever de novo, começa outra conversa, com o robô. */
export const closeConversation = ({ actor, ...target }: SeenTarget): Promise<void> =>
  withTenant(target.tenantId, async (db) => {
    const { tenantId, id, status } = await lockSeen(db, target);
    await db.conversation.update({
      where: { tenantId_id: { tenantId, id } },
      data: { status: "closed", state: {} },
    });
    await discardDrafts(db, tenantId, id);
    await recordAudit(db, tenantId, actor, {
      entityType: "conversation",
      entityId: id,
      action: "closed",
      before: { status },
      after: { status: "closed" },
    });
  });

/** Responde ao cliente, e assume a conversa: dois respondendo confundem. Devolve o ID. */
export function replyToCustomer(
  { actor, text, ...target }: SeenTarget & { text: string },
  key: RequestKey,
  now = new Date(),
): Promise<string> {
  const { tenantId, conversationId } = target;
  return withTenant(tenantId, (db) =>
    runOnce(db, { tenantId, ...key, request: { conversationId, text } }, now, async () => {
      await lockAttendant(db, tenantId, actor);
      const conversation = await lockSeen(db, target);
      const deadline = await findReplyDeadline(db, tenantId, conversationId);
      if (!deadline || deadline <= now) throw new ReplyWindowClosedError();

      await assign(db, conversation, actor);
      // O rascunho enviado sem mudar uma vírgula é da IA, com o aval de quem o mandou.
      const isApproved = (await findDraft(db, tenantId, conversationId))?.text === text;
      const author = isApproved ? { ...actor, type: "ai" as const } : actor;
      await discardDrafts(db, tenantId, conversationId);
      return queueMessage(db, { tenantId, conversationId, text, author }, now);
    }),
  );
}

/** Quem cuidava delas perdeu o acesso: voltam a esperar por alguém da equipe. */
export async function leaveConversations(
  db: TenantDb,
  { tenantId, memberId, actor }: { tenantId: string; memberId: string; actor: Actor },
): Promise<void> {
  const mine = { tenantId, assignedToId: memberId, status: "human" as const };
  const left = await db.conversation.findMany({
    where: mine,
    // Uma a uma, cada uma trava o seu cliente: na ordem de quem junta dois cadastros.
    orderBy: [{ customerId: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  for (const { id } of left) {
    const { status, assignedToId } = await lockConversation(db, tenantId, id);
    if (status !== "human" || assignedToId !== memberId) continue;
    const after = { status: "waiting_human", assignedToId: null } as const;
    await db.conversation.update({ where: { tenantId_id: { tenantId, id } }, data: after });
    await recordAudit(db, tenantId, actor, {
      entityType: "conversation",
      entityId: id,
      action: "left",
      before: { status, assignedToId },
      after,
    });
  }
}

/**
 * Espera quem estiver mudando o acesso dela, e confere como ficou: a conversa não pode acabar
 * com quem já saiu. Antes da conversa, que é a ordem de `updateMember`.
 */
async function lockAttendant(db: TenantDb, tenantId: string, { id }: Actor): Promise<void> {
  await db.$executeRaw`
    SELECT 1 FROM memberships
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR SHARE`;
  const member =
    id &&
    (await db.membership.findUnique({
      where: { tenantId_id: { tenantId, id } },
      select: { role: true, canViewAllSchedules: true, disabledAt: true },
    }));
  if (!member || !canAttend(member)) throw new ForbiddenError();
}

async function assign(
  db: TenantDb,
  { tenantId, id, status, assignedToId }: Conversation,
  actor: Actor,
): Promise<void> {
  if (status === "human" && assignedToId === actor.id) return;
  const after = { status: "human", assignedToId: actor.id } as const;
  await db.conversation.update({ where: { tenantId_id: { tenantId, id } }, data: after });
  await recordAudit(db, tenantId, actor, {
    entityType: "conversation",
    entityId: id,
    action: "taken",
    before: { status, assignedToId },
    after,
  });
}

async function lockOpen(
  db: TenantDb,
  { tenantId, conversationId }: Omit<Target, "actor">,
): Promise<Conversation> {
  const conversation = await lockConversation(db, tenantId, conversationId);
  if (conversation.status === "closed") throw new ConversationClosedError();
  return conversation;
}

async function lockSeen(
  db: TenantDb,
  { lastReceivedId, ...target }: Omit<SeenTarget, "actor">,
): Promise<Conversation> {
  const conversation = await lockOpen(db, target);
  const lastId = await findLastReceivedId(db, target.tenantId, target.conversationId);
  if (lastId !== lastReceivedId) throw new UnseenMessageError();
  return conversation;
}
