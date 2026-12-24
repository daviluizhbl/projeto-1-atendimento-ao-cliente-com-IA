import { z } from "zod";
import type { TenantDb } from "@/server/platform/db";
import { currentRequestContext } from "@/server/platform/request-context";

const id = z.uuid();
const instant = z.iso.datetime();

/** O que o worker sabe processar. Só IDs e horários: quem processa busca os dados atuais. */
export const EVENTS = {
  /** Chegou a hora de um lembrete. */
  "reminder.due": z.strictObject({ reminderId: id }),
  /** Um pedaço da agenda voltou a ficar livre. */
  "agenda.released": z.strictObject({ professionalId: id, from: instant, until: instant }),
  /** Uma oferta foi criada: avisar o cliente. */
  "waitlist.offered": z.strictObject({ offerId: id }),
  /** O prazo de uma oferta acabou. */
  "waitlist.offer_expired": z.strictObject({ offerId: id }),
  /** Alguém voltou a esperar: procurar horário na janela inteira dele. */
  "waitlist.returned": z.strictObject({ entryId: id }),
  /** A janela em que o cliente queria ser atendido acabou. */
  "waitlist.entry_expired": z.strictObject({ entryId: id }),
} as const;

export type EventType = keyof typeof EVENTS;
export type EventPayload<Type extends EventType> = z.infer<(typeof EVENTS)[Type]>;

export type NewEvent = {
  [Type in EventType]: {
    type: Type;
    payload: EventPayload<Type>;
    /** O que originou o evento. A mesma origem não o registra duas vezes. */
    subject: string;
    /** Quando processar. Sem isto, assim que o worker puder. */
    availableAt?: Date;
  };
}[EventType];

/** Vai na mesma transação da mudança: ou ficam as duas, ou nenhuma. */
export async function publish(
  db: TenantDb,
  tenantId: string,
  events: readonly NewEvent[],
): Promise<void> {
  if (events.length === 0) return;
  const correlationId = currentRequestContext()?.correlationId;
  await db.outboxEvent.createMany({
    data: events.map(({ type, payload, subject, availableAt }) => ({
      tenantId,
      type,
      payload,
      dedupeKey: `${type}:${subject}`,
      availableAt,
      correlationId,
    })),
    skipDuplicates: true,
  });
}
