import { subHours } from "date-fns";
import { localDate } from "@/lib/time";
import { describeCatalog } from "@/server/modules/catalog/public-catalog";
import { withTenant } from "@/server/platform/db";
import type { Desk } from "./flow";
import { readCourtesy } from "./keywords";
import { findConversation } from "./open-conversation";
import { readState } from "./state";

export type Turn = NonNullable<Awaited<ReturnType<typeof openTurn>>>;

export interface Line {
  text: string;
  writtenAt: Date;
}

/** Tudo o que é preciso para responder ao que o cliente escreveu, ou nulo se não há nada novo. */
export async function openTurn(tenantId: string, conversationId: string, now: Date) {
  const found = await withTenant(tenantId, async (db) => {
    const mine = { tenantId, conversationId };
    const unread = await db.message.findMany({
      where: { ...mine, direction: "inbound", handledAt: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, body: true, createdAt: true },
    });
    const last = unread.at(-1);
    if (!last) return null;

    const sent = { ...mine, direction: "outbound" as const };
    return {
      unread,
      last,
      conversation: await findConversation(db, tenantId, conversationId),
      settings: await db.aiSettings.findUniqueOrThrow({
        where: { tenantId },
        include: { tenant: { select: { status: true } } },
      }),
      /** A última coisa que tinha chegado à pessoa quando ela escreveu. */
      lastRead: await db.message.findFirst({
        where: {
          ...sent,
          status: { in: ["sent", "delivered", "read"] },
          sentAt: { lt: last.createdAt },
        },
        orderBy: { sentAt: "desc" },
        select: { id: true, sentAt: true },
      }),
      recentReplies: await db.message.count({
        where: { ...sent, authorType: "system", createdAt: { gt: subHours(now, 1) } },
      }),
    };
  });
  if (!found) return null;

  const { conversation, unread, last } = found;
  const catalog = await describeCatalog(tenantId);
  const desk: Desk = {
    tenantId,
    customer: { type: "customer", id: conversation.customerId },
    catalog,
    now,
  };
  const lines = unread.flatMap(linesOf);
  const writtenAt = last.createdAt;
  const state = readState(conversation.state);
  // Quem some por horas e volta recomeça. A pergunta tem o prazo dela, que pode ser outro.
  const { stateExpiresAt } = conversation;
  const isStale = stateExpiresAt !== null && stateExpiresAt <= writtenAt;
  const isPending = state.pending && writtenAt < state.pending.expiresAt;
  return {
    ...found,
    desk,
    catalog,
    lines,
    /** Sem os cumprimentos e agradecimentos. */
    spoken: lines.filter(({ text }) => readCourtesy(text) === null),
    writtenAt,
    today: localDate(writtenAt, catalog.business.timezone),
    /** Como estava, mesmo que já tenha vencido. */
    state,
    pending: isPending ? state.pending : undefined,
    plan: isStale ? undefined : state.plan,
    options: isStale ? undefined : state.options,
  };
}

/** Áudio, imagem e afins chegam como "[áudio]": deles só se aproveita a legenda. */
const MARKER = /^\[[^\]\n]{1,20}\]\s*/;

export const textOf = (body: string | null): string => (body ?? "").replace(MARKER, "").trim();

const linesOf = ({ body, createdAt }: { body: string | null; createdAt: Date }): Line[] =>
  textOf(body)
    .split("\n")
    .map((line) => ({ text: line.trim(), writtenAt: createdAt }))
    .filter(({ text }) => text !== "");
