import { subHours } from "date-fns";
import { formatPrice, formatTime } from "@/lib/format";
import { addDaysToDate, datesBetween, weekdayOf } from "@/lib/time";
import type { PromptContext } from "@/server/modules/ai/prompts";
import { withTenant } from "@/server/platform/db";
import { textOf, type Turn } from "./open-turn";

const MAX_MESSAGES = 10;
const HISTORY_HOURS = 24;
const MAX_TEXT = 1_000;
const DAYS_LISTED = 14;

const clip = (text: string): string => text.slice(0, MAX_TEXT);

/** O que a IA precisa para entender a mensagem, e só isso: nem telefone nem nome de cadastro. */
export async function describeForAi(turn: Turn): Promise<PromptContext> {
  const { desk, catalog, conversation, settings, unread, writtenAt, today, plan } = turn;
  const { tenantId } = desk;
  const { name, timezone } = catalog.business;
  const recent = await withTenant(tenantId, (db) =>
    db.message.findMany({
      where: {
        tenantId,
        conversationId: conversation.id,
        id: { notIn: unread.map(({ id }) => id) },
        // Só o que os dois lados chegaram a ver.
        status: { in: ["received", "sent", "delivered", "read"] },
        createdAt: { gt: subHours(writtenAt, HISTORY_HOURS) },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_MESSAGES,
      select: { direction: true, body: true },
    }),
  );

  return {
    now: { date: today, weekday: weekday(today), time: formatTime(writtenAt, timezone) },
    upcoming_days: Object.fromEntries(
      datesBetween(addDaysToDate(today, 1), addDaysToDate(today, DAYS_LISTED)).map((date) => [
        date,
        weekday(date),
      ]),
    ),
    business: { name, assistant_name: settings.assistantName, tone: settings.tone },
    services: catalog.services.map((service) => ({
      name: service.name,
      description: service.description,
      duration_minutes: service.durationMinutes,
      price: formatPrice(service.priceCents),
      professionals: service.professionals.map((professional) => professional.name),
    })),
    current_goal: plan?.goal ?? null,
    history: recent.reverse().map(({ direction, body }) => ({
      from: direction === "inbound" ? "customer" : "business",
      text: clip(body ?? ""),
    })),
    messages: unread
      .map(({ body }) => clip(textOf(body)))
      .filter((text) => text !== "")
      .slice(-MAX_MESSAGES),
  };
}

const WEEKDAYS = [
  ...["domingo", "segunda-feira", "terça-feira", "quarta-feira"],
  ...["quinta-feira", "sexta-feira", "sábado"],
];
const weekday = (date: string): string => WEEKDAYS[weekdayOf(date)] ?? "";
