import * as z from "zod/mini";

// O que a tela lê das respostas da API. Só os campos que ela usa.

/** A API escreve instantes em ISO. */
export const instant = z.pipe(
  z.iso.datetime(),
  z.transform((text) => new Date(text)),
);

export const appointmentStatus = z.enum([
  "pending_confirmation",
  "confirmed",
  "completed",
  "no_show",
  "cancelled",
  "rescheduled",
]);

export const agendaItem = z.object({
  id: z.string(),
  startsAt: instant,
  endsAt: instant,
  status: appointmentStatus,
  customerName: z.nullable(z.string()),
  serviceName: z.string(),
  professionalId: z.string(),
  professionalName: z.string(),
});
export type AgendaItem = z.infer<typeof agendaItem>;

/** Quem ficou marcado onde não será mais atendido. */
export const affected = z.array(agendaItem);

export const opening = z.object({ startsAt: instant, professionalIds: z.array(z.string()) });
export type Opening = z.infer<typeof opening>;

/** A resposta de quem procura horários livres. */
export const openingsAnswer = z.object({ openings: z.array(opening) });

const alternatives = z.object({ alternatives: z.array(opening) });

/** Os horários que o erro "já ocupado" sugere no lugar. */
export const alternativesIn = (details: unknown): Opening[] =>
  alternatives.safeParse(details).data?.alternatives ?? [];
