import { z } from "zod";

// Em que ponto a conversa está. Fica em `conversations.state` e é conferido ao ler e ao
// gravar: um estado que esta versão não entende vale como conversa nova.

const id = z.uuid();
const instant = z.iso.datetime().transform((text) => new Date(text));
const money = z.int().min(0);

const goal = z.enum(["book", "reschedule", "cancel"]);

export const MAX_OPTIONS = 20;

/** O que o cliente quer e o que ele já escolheu. */
const planSchema = z.strictObject({
  goal,
  /** O agendamento a remarcar ou cancelar. */
  appointmentId: id.optional(),
  serviceId: id.optional(),
  /** Nulo: tanto faz. */
  professionalId: id.nullable().optional(),
  date: z.iso.date().optional(),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
});

/** Uma linha de uma lista numerada: o plano que passa a valer, ou alguém da equipe. */
const optionSchema = z.union([planSchema, z.strictObject({ goal: z.literal("human") })]);

const asked = {
  /** A mensagem que fez a pergunta: só vale um "sim" escrito depois dela. */
  messageId: id,
  expiresAt: instant,
};

/** Uma pergunta de sim ou não, com tudo o que o "sim" autoriza. Nada além disto é gravado. */
const pendingSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("book"),
    ...asked,
    serviceId: id,
    professionalId: id,
    startsAt: instant,
    priceCents: money,
  }),
  z.strictObject({
    kind: z.literal("reschedule"),
    ...asked,
    appointmentId: id,
    professionalId: id,
    startsAt: instant,
  }),
  z.strictObject({ kind: z.literal("cancel"), ...asked, appointmentId: id }),
  /** O lembrete perguntou se a pessoa vem. */
  z.strictObject({ kind: z.literal("attendance"), ...asked, appointmentId: id }),
  /** A lista de espera ofereceu um horário. */
  z.strictObject({ kind: z.literal("offer"), ...asked, offerId: id, priceCents: money }),
]);

const stateSchema = z.strictObject({
  plan: planSchema.optional(),
  /** O que cada número da última lista quer dizer. */
  options: z.array(optionSchema).max(MAX_OPTIONS).optional(),
  pending: pendingSchema.optional(),
});

export type Goal = z.infer<typeof goal>;
export type Plan = z.infer<typeof planSchema>;
export type Option = z.infer<typeof optionSchema>;
export type Pending = z.infer<typeof pendingSchema>;
export type ConversationState = z.infer<typeof stateSchema>;

type WithoutMessage<Kind> = Kind extends unknown ? Omit<Kind, "messageId"> : never;
/** Uma pergunta que ainda vai ser feita: a mensagem dela só existe quando for gravada. */
export type Question = WithoutMessage<Pending>;

export const readState = (stored: unknown): ConversationState =>
  stateSchema.safeParse(stored).data ?? {};

/** O que vai para o banco. Lança se o próprio código montou algo que depois não leria. */
export function writeState(state: ConversationState): object {
  const stored = JSON.parse(JSON.stringify(state)) as object;
  stateSchema.parse(stored);
  return stored;
}
