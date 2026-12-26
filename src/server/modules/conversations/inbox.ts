import { addHours, subMinutes } from "date-fns";
import { z } from "zod";
import type { MessageStatus } from "@/generated/prisma/enums";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import { findDraft, HANDOFF_REASONS, type HandoffReason } from "./handoff";
import type { inboxQuery } from "./input";

// O que a equipe vê das conversas.

const PAGE = 50;
/** Depois disto sem o cliente escrever, a Meta só entrega modelos aprovados. */
const REPLY_HOURS = 24;
/** Depois disto sem resposta, a conversa que um colega assumiu passa a ser assunto de todos. */
const PATIENCE_MINUTES = 10;

/** De quem teve os dados apagados não sobra o que ler. */
const OF_SOMEONE = { customer: { anonymizedAt: null } };

/** O que os dois lados viram ou ainda vão ver. Rascunho não é conversa. */
const HISTORY: MessageStatus[] = ["received", "queued", "sent", "delivered", "read", "failed"];

const NAMED = { select: { id: true, user: { select: { name: true } } } } as const;
const SUMMARY = {
  id: true,
  status: true,
  category: true,
  priority: true,
  lastMessageAt: true,
  customer: { select: { id: true, name: true, phone: true } },
  assignedTo: NAMED,
} as const;

const describeMember = (member: { id: string; user: { name: string } } | null) =>
  member && { id: member.id, name: member.user.name };

const LATEST_FIRST = [{ lastMessageAt: "desc" as const }, { id: "desc" as const }];
/** Primeiro as de prioridade alta; entre iguais, quem espera há mais tempo. */
const MOST_URGENT_FIRST = [
  { priority: "asc" as const },
  { lastMessageAt: "asc" as const },
  { id: "asc" as const },
];

/**
 * Da mais recente à mais antiga, sem as encerradas, salvo se forem elas as pedidas. As que
 * esperam pela equipe vêm na ordem em que convém atender.
 */
export function listConversations(
  tenantId: string,
  { status, category, priority, after }: z.infer<typeof inboxQuery> = {},
) {
  return withTenant(tenantId, async (db) => {
    const conversations = await db.conversation.findMany({
      where: { tenantId, status: status ?? { not: "closed" }, category, priority, ...OF_SOMEONE },
      orderBy: status === "waiting_human" ? MOST_URGENT_FIRST : LATEST_FIRST,
      take: PAGE,
      ...(after && { cursor: { tenantId_id: { tenantId, id: after } }, skip: 1 }),
      select: SUMMARY,
    });
    const last = await lastMessages(
      db,
      tenantId,
      conversations.map(({ id }) => id),
    );
    return conversations.map(({ assignedTo, ...conversation }) => ({
      ...conversation,
      assignedTo: describeMember(assignedTo),
      lastMessage: last.get(conversation.id) ?? null,
    }));
  });
}

interface LastMessage {
  direction: "inbound" | "outbound";
  text: string | null;
}

/** Pelo Prisma, viriam todas as mensagens de todas as conversas da página. */
async function lastMessages(
  db: TenantDb,
  tenantId: string,
  ids: string[],
): Promise<Map<string, LastMessage>> {
  const rows = await db.$queryRaw<(LastMessage & { id: string })[]>`
    SELECT listed.id, last.direction, last.body AS text
    FROM unnest(${ids}::uuid[]) AS listed (id)
    CROSS JOIN LATERAL (
      SELECT direction, body FROM messages
      WHERE tenant_id = ${tenantId}::uuid AND conversation_id = listed.id
        AND status NOT IN ('draft', 'discarded')
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    ) AS last`;
  return new Map(rows.map(({ id, ...message }) => [id, message]));
}

/** Uma conversa com a página mais recente do histórico, ou a que vem antes de `before`. */
export function readConversation(tenantId: string, id: string, before?: string) {
  return withTenant(tenantId, async (db) => {
    const conversation = await db.conversation.findUnique({
      where: { tenantId_id: { tenantId, id }, ...OF_SOMEONE },
      select: SUMMARY,
    });
    if (!conversation) throw new NotFoundError("Não encontramos esta conversa.");

    const mine = { tenantId, conversationId: id };
    const latest = [{ createdAt: "desc" as const }, { id: "desc" as const }];
    const messages = await db.message.findMany({
      where: { ...mine, status: { in: HISTORY } },
      orderBy: latest,
      take: PAGE,
      ...(before && { cursor: { tenantId_id: { tenantId, id: before } }, skip: 1 }),
      select: {
        id: true,
        direction: true,
        status: true,
        authorType: true,
        author: NAMED,
        body: true,
        createdAt: true,
      },
    });
    return {
      ...conversation,
      assignedTo: describeMember(conversation.assignedTo),
      /** Por que o robô chamou a equipe, enquanto alguém ainda não assumiu. */
      handoffReason:
        conversation.status === "waiting_human" ? await findHandoffReason(db, tenantId, id) : null,
      /** Volta com a resposta, com o encerrar e o devolver: prova que a última foi vista. */
      lastReceivedId: await findLastReceivedId(db, tenantId, id),
      /** Até quando o WhatsApp entrega uma resposta. */
      replyUntil: await findReplyDeadline(db, tenantId, id),
      /** O que a IA sugere responder. */
      draft: await findDraft(db, tenantId, id),
      messages: messages.reverse().map(({ authorType, author, body, ...message }) => ({
        ...message,
        author: { type: authorType, member: describeMember(author) },
        text: body,
      })),
    };
  });
}

/**
 * Conversas que alguém assumiu e em que a última palavra é do cliente. Quem assumiu fica sabendo
 * na hora; os outros, só quando a resposta demora.
 */
export async function countUnanswered(
  db: TenantDb,
  tenantId: string,
  memberId: string,
  now: Date,
): Promise<number> {
  const [found] = await db.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM conversations AS taken
    CROSS JOIN LATERAL (
      SELECT direction, created_at FROM messages
      WHERE tenant_id = taken.tenant_id AND conversation_id = taken.id
        AND status NOT IN ('draft', 'discarded')
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    ) AS last
    WHERE taken.tenant_id = ${tenantId}::uuid AND taken.status = 'human'
      AND last.direction = 'inbound'
      AND (
        taken.assigned_to_id = ${memberId}::uuid
        OR last.created_at <= ${subMinutes(now, PATIENCE_MINUTES)}
      )`;
  return found?.count ?? 0;
}

const handedOver = z.object({ reason: z.enum(HANDOFF_REASONS) });

async function findHandoffReason(
  db: TenantDb,
  tenantId: string,
  conversationId: string,
): Promise<HandoffReason | null> {
  const last = await db.auditLog.findFirst({
    where: {
      tenantId,
      entityType: "conversation",
      entityId: conversationId,
      action: "handed_over",
    },
    orderBy: { createdAt: "desc" },
    select: { after: true },
  });
  return handedOver.safeParse(last?.after).data?.reason ?? null;
}

/** Pela ordem de chegada: a Meta pode entregar hoje, sem ninguém ter lido, algo de ontem. */
export async function findLastReceivedId(
  db: TenantDb,
  tenantId: string,
  conversationId: string,
): Promise<string | null> {
  const last = await db.message.findFirst({
    where: { tenantId, conversationId, direction: "inbound" },
    orderBy: { id: "desc" },
    select: { id: true },
  });
  return last && last.id;
}

/** Conta da última vez em que o cliente escreveu, não importa quando soubemos. */
export async function findReplyDeadline(
  db: TenantDb,
  tenantId: string,
  conversationId: string,
): Promise<Date | null> {
  const last = await db.message.findFirst({
    where: { tenantId, conversationId, direction: "inbound" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return last && addHours(last.createdAt, REPLY_HOURS);
}
