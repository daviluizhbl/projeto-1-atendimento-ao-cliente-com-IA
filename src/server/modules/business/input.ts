import { z } from "zod";
import { ClosureKind, ConversationCategory } from "@/generated/prisma/enums";
import { plain } from "@/lib/plain-text";
import { phoneSchema } from "@/server/modules/customers/phone";
import { weeklyIntervals } from "@/server/modules/scheduling/input";
import { date, longText, optional, text, whole } from "@/server/platform/http/fields";

// O que as rotas de configuração do negócio aceitam. Os `…Changes` trazem só o que mudou: uma
// tela aberta há tempo não desfaz o que outra salvou.

const HOUR = 60;
const DAY = 24 * HOUR;

export const hoursBody = z.strictObject({ hours: weeklyIntervals });

export const closureBody = z.strictObject({
  date,
  kind: z.enum(ClosureKind, "Tipo inválido."),
  name: text(80),
});

export const profileBody = z.strictObject({
  name: text(80),
  phone: optional(phoneSchema),
  address: optional(longText(300)),
  paymentMethods: optional(longText(300)),
  timezone: z
    .string("Escolha o fuso.")
    .refine((zone) => zone === "UTC" || Intl.supportedValuesOf("timeZone").includes(zone), {
      error: "Fuso desconhecido.",
    }),
});
export const profileChanges = profileBody.partial();

export const slugBody = z.strictObject({
  // O mesmo formato do CHECK em tenants.
  slug: z
    .string("Informe o endereço.")
    .trim()
    .toLowerCase()
    .min(3, "Use pelo menos 3 caracteres.")
    .max(60, "Use até 60 caracteres.")
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use só letras sem acento, números e hífen."),
});

const minuteOfDay = whole(0, DAY - 1);

export const policiesBody = z.strictObject({
  slotStepMinutes: whole(5, 4 * HOUR),
  cancelMinNoticeMinutes: whole(0, 30 * DAY),
  rescheduleMinNoticeMinutes: whole(0, 30 * DAY),
  waitlistOfferMinutes: whole(5, DAY),
  quietFromMinute: minuteOfDay,
  quietUntilMinute: minuteOfDay,
  /** Os mesmos limites do CHECK em tenant_settings. */
  dailyMessageLimit: whole(10, 10_000),
});
export const policiesChanges = policiesBody.partial();

const MAX_REMINDERS = 5;

export const remindersBody = z.strictObject({
  rules: z
    .array(
      z.strictObject({
        minutesBefore: whole(15, 14 * DAY),
        asksForConfirmation: z.boolean(),
      }),
    )
    .max(MAX_REMINDERS, `Use até ${MAX_REMINDERS} lembretes.`)
    .refine(
      (rules) => new Set(rules.map(({ minutesBefore }) => minutesBefore)).size === rules.length,
      "Há dois lembretes com a mesma antecedência.",
    ),
});

const confidence = z
  .number("Use um número de 0 a 1.")
  .min(0, "Use um número de 0 a 1.")
  .max(1, "Use um número de 0 a 1.");

const categories = z.array(z.enum(ConversationCategory, "Categoria inválida."));

const aiSettingsBody = z.strictObject({
  enabled: z.boolean(),
  assistantName: text(40),
  tone: text(120),
  executeConfidence: confidence,
  clarifyConfidence: confidence,
  /** Os assuntos que passam a ser do robô e os que voltam para a equipe, como em `listChanges`. */
  automatedCategories: z.strictObject({ add: categories, remove: categories }),
  /** Nulas: vale o texto do sistema. */
  greetingMessage: optional(longText(500)),
  handoffMessage: optional(longText(500)),
  fallbackMessage: optional(longText(500)),
});
export const aiSettingsChanges = aiSettingsBody.partial();

export const channelBody = z.strictObject({ active: z.boolean() });

const MAX_KEYWORDS = 10;

export const readyAnswerBody = z.strictObject({
  title: text(60),
  keywords: z
    .array(text(40))
    // Guardadas do jeito em que são procuradas: "Wi-Fi" acha "tem wifi?" e "wi fi".
    .transform((keywords) => [...new Set(keywords.map(plain))].filter((word) => word !== ""))
    .pipe(
      z
        .array(z.string().min(2, "Use palavras com 2 letras ou mais."))
        .min(1, "Informe ao menos uma palavra.")
        .max(MAX_KEYWORDS, `Use até ${MAX_KEYWORDS} palavras.`),
    ),
  answer: longText(1_000),
});
export const readyAnswerChanges = readyAnswerBody.partial();
