import { z } from "zod";
import { ConversationCategory, ConversationPriority } from "@/generated/prisma/enums";

const INTENTS = [
  "book",
  "reschedule",
  "cancel",
  "confirm_attendance",
  "ask_availability",
  "ask_price",
  "ask_info",
  "complaint",
  "billing",
  "human_handoff",
  "other",
] as const;

const name = z.string().max(200).nullable();

const entitiesSchema = z.strictObject({
  service_name: name,
  professional_name: name,
  /** AAAA-MM-DD. */
  date: z.iso.date().nullable(),
  /** HH:MM. */
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  client_name: name,
});

/**
 * O contrato com a IA (docs/ARCHITECTURE.md). Campo a mais, a menos ou fora da lista é saída
 * inválida: nada se aproveita dela.
 */
export const interpretationSchema = z.strictObject({
  intent: z.enum(INTENTS),
  category: z.enum(ConversationCategory),
  priority: z.enum(ConversationPriority),
  confidence: z.number().min(0).max(1),
  entities: entitiesSchema,
  missing_fields: z.array(entitiesSchema.keyof()).max(5),
  needs_human: z.boolean(),
  /** O que a equipe poderia responder. Nunca vai ao cliente sem alguém aprovar. */
  draft_reply: z.string().min(1).max(2_000),
});

export type Interpretation = z.infer<typeof interpretationSchema>;
