import { formatPrice, formatTime } from "@/lib/format";
import { clip } from "@/lib/plain-text";
import { addDaysToDate, datesBetween, localDate, weekdayOf } from "@/lib/time";
import type { PublicCatalog } from "@/server/modules/catalog/public-catalog";
import type { PromptContext } from "./prompts";

/** Quantas mensagens novas e quantas antigas a IA lê. */
export const MAX_MESSAGES = 10;
const MAX_TEXT = 1_000;
const DAYS_LISTED = 14;

interface Situation {
  catalog: PublicCatalog;
  assistant: { assistantName: string; tone: string };
  /** Quando o cliente escreveu: "amanhã" conta daqui. */
  writtenAt: Date;
  goal: PromptContext["current_goal"];
  /** Da mais antiga à mais nova, como `messages`. */
  history: PromptContext["history"];
  messages: string[];
}

/** O que a IA precisa para entender a mensagem, e só isso: nem telefone nem nome de cadastro. */
export function buildContext(situation: Situation): PromptContext {
  const { catalog, assistant, writtenAt, goal, history, messages } = situation;
  const { name, timezone } = catalog.business;
  const today = localDate(writtenAt, timezone);
  return {
    now: { date: today, weekday: weekday(today), time: formatTime(writtenAt, timezone) },
    upcoming_days: Object.fromEntries(
      datesBetween(addDaysToDate(today, 1), addDaysToDate(today, DAYS_LISTED)).map((date) => [
        date,
        weekday(date),
      ]),
    ),
    business: { name, assistant_name: assistant.assistantName, tone: assistant.tone },
    services: catalog.services.map((service) => ({
      name: service.name,
      description: service.description,
      duration_minutes: service.durationMinutes,
      price: formatPrice(service.priceCents),
      professionals: service.professionals.map((professional) => professional.name),
    })),
    current_goal: goal,
    history: history.map(({ from, text }) => ({ from, text: clip(text, MAX_TEXT) })),
    messages: messages
      .map((text) => clip(text, MAX_TEXT))
      .filter((text) => text !== "")
      .slice(-MAX_MESSAGES),
  };
}

const WEEKDAYS = [
  ...["domingo", "segunda-feira", "terça-feira", "quarta-feira"],
  ...["quinta-feira", "sexta-feira", "sábado"],
];
const weekday = (date: string): string => WEEKDAYS[weekdayOf(date)] ?? "";
