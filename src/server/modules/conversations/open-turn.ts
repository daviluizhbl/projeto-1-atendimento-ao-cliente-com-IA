import { subHours } from "date-fns";
import { localDate } from "@/lib/time";
import { describeCatalog } from "@/server/modules/catalog/public-catalog";
import { withTenant } from "@/server/platform/db";
import { factsOf } from "./facts";
import { ANSWER_HOURS, type Desk } from "./flow";
import { isCommand, readCourtesy } from "./keywords";
import { readNotice } from "./notices";
import { findConversation } from "./open-conversation";
import { readState } from "./state";

export type Turn = NonNullable<Awaited<ReturnType<typeof openTurn>>>;

export interface Line {
  text: string;
  writtenAt: Date;
  /** O que ela responde: a mensagem citada ou, sem citar nenhuma, a última que tinha chegado. */
  answering: { id: string; sentAt: Date | null } | null;
  /** Se ela citou a mensagem que responde: aí não há dúvida de que a leu. */
  isQuoting: boolean;
  /** Se a última pergunta do robô já tinha chegado: antes disso, um número é de outra lista. */
  sawQuestion: boolean;
}

const preferenceIn = ({ text }: Line) =>
  (["stop", "resume"] as const).find((command) => isCommand(command, text));

/** Tudo o que é preciso para responder ao que o cliente escreveu, ou nulo se não há nada novo. */
export async function openTurn(tenantId: string, conversationId: string, now: Date) {
  const found = await withTenant(tenantId, async (db) => {
    const mine = { tenantId, conversationId };
    const unread = await db.message.findMany({
      where: { ...mine, direction: "inbound", handledAt: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, body: true, createdAt: true, quotedId: true },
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
        select: { id: true, sentAt: true, createdAt: true, body: true },
      }),
      /** A mensagem dela antes destas. */
      previous: await db.message.findFirst({
        where: { ...mine, direction: "inbound", handledAt: { not: null } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { body: true },
      }),
      quoted: await db.message.findMany({
        where: { tenantId, externalId: { in: unread.flatMap(({ quotedId }) => quotedId ?? []) } },
        select: { id: true, sentAt: true, createdAt: true, externalId: true },
      }),
      recentReplies: await db.message.count({
        where: { ...sent, authorType: "system", createdAt: { gt: subHours(now, 1) } },
      }),
      openHours: await db.businessHour.findMany({
        where: { tenantId },
        select: { weekday: true, startMinute: true, endMinute: true },
      }),
      readyAnswers: await db.readyAnswer.findMany({
        where: { tenantId },
        orderBy: { title: "asc" },
        select: { keywords: true, answer: true },
      }),
    };
  });
  if (!found) return null;

  const { conversation, unread, last, lastRead, previous, quoted, readyAnswers } = found;
  const catalog = await describeCatalog(tenantId);
  const desk: Desk = {
    tenantId,
    customer: { type: "customer", id: conversation.customerId },
    catalog,
    now,
  };
  const { stateExpiresAt } = conversation;
  // A pergunta e o prazo dela são gravados com a mesma hora.
  const askedAt = stateExpiresAt && subHours(stateExpiresAt, ANSWER_HOURS);
  const written = unread.flatMap(({ body, createdAt: writtenAt, quotedId }): Line[] => {
    const cited = quoted.find(({ externalId }) => externalId === quotedId) ?? null;
    const isQuoting = quotedId !== null;
    const answering = isQuoting ? cited : lastRead;
    const hasArrived = !!answering?.sentAt && (isQuoting || answering.sentAt < writtenAt);
    const sawQuestion = !askedAt || (hasArrived && answering.createdAt >= askedAt);
    return linesOf(body).map((text) => ({ text, writtenAt, answering, isQuoting, sawQuestion }));
  });
  const lines = written.filter((line) => !preferenceIn(line));
  const spoken = lines.filter(({ text }) => readCourtesy(text) === null);
  const answered = (spoken.at(-1) ?? lines.at(-1))?.answering;
  const writtenAt = last.createdAt;
  const state = readState(conversation.state);
  // Quem some por horas e volta recomeça. A pergunta tem o prazo dela, que pode ser outro.
  const isStale = stateExpiresAt !== null && stateExpiresAt <= writtenAt;
  const isPending = state.pending && writtenAt < state.pending.expiresAt;
  return {
    ...found,
    desk,
    catalog,
    facts: factsOf(catalog.business, readyAnswers),
    /** PARAR ou RECEBER, se ela pediu. Vale o último. */
    preference: written.map(preferenceIn).findLast(Boolean),
    /** O resto do que ela escreveu. */
    lines,
    /** Sem os cumprimentos e agradecimentos. */
    spoken,
    /** O aviso que ela tinha acabado de ler, se foi um. */
    notice: answered ? await readNotice(desk, answered.id) : null,
    /** O que ela tinha dito na mensagem anterior. */
    justSaid: linesOf(previous?.body ?? null),
    writtenAt,
    /** O que ela acabou de ler. Quem volta em outra hora não está insistindo. */
    justRead: (!isStale && lastRead?.body) || "",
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

const linesOf = (body: string | null): string[] =>
  textOf(body)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
