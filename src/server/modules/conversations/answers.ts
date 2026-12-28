import { formatPrice, formatTime } from "@/lib/format";
import { confirmAttendance } from "@/server/modules/scheduling/attendance";
import {
  listUpcomingAppointments,
  type AppointmentSummary,
} from "@/server/modules/scheduling/appointments";
import { bookAppointment } from "@/server/modules/scheduling/book";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import {
  acceptOffer,
  declineOffer,
  describeOffer,
  findOpenOffer,
} from "@/server/modules/scheduling/waitlist/offers";
import type { TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import { ask, describe, HUMAN, type Desk, type Reply } from "./flow";
import type { Pending, Plan, Question } from "./state";

/** O que o negócio perguntou por conta própria: não faz parte de um plano do cliente. */
export type NoticeKind = { kind: "attendance" | "offer" };

export type Offered = Extract<Pending, { kind: "offer" }>;

export const isNotice = (pending: Pending): pending is Extract<Pending, NoticeKind> =>
  pending.kind === "attendance" || pending.kind === "offer";

export type Notice = Extract<Question, NoticeKind>;

/**
 * O aviso que espera a resposta dele, segundo a agenda: a conversa só guarda o último. Com
 * `answered`, o que vai sobrar depois que ele responder a este.
 */
export async function findOpenNotice(
  { tenantId, customer, now }: Desk,
  answered?: Pending,
): Promise<Notice | null> {
  const offerId = answered?.kind === "offer" ? answered.offerId : undefined;
  const offer = await findOpenOffer(tenantId, customer.id, now, offerId);
  if (offer) return { kind: "offer", ...offer };
  const confirmedId = answered?.kind === "attendance" ? answered.appointmentId : undefined;
  const upcoming = await listUpcomingAppointments(tenantId, customer.id, now);
  const asked = upcoming.find(
    ({ id, status }) => status === "pending_confirmation" && id !== confirmedId,
  );
  return asked ? { kind: "attendance", appointmentId: asked.id, expiresAt: asked.startsAt } : null;
}

const mustOwn =
  ({ customer }: Desk) =>
  ({ customerId }: { customerId: string }): void => {
    if (customerId !== customer.id) throw new NotFoundError();
  };

/** Grava o que contar ao cliente, na transação que fez a mudança. */
export type Tell = (db: TenantDb, news: string) => Promise<void>;

/**
 * O cliente disse "sim". É o único lugar da conversa que muda a agenda, e só com os dados que
 * estavam na pergunta. Quem confere se ainda dá é o mesmo código do painel e da página pública.
 *
 * O que contar a ele entra junto: se o worker morrer no meio, ou valem os dois, ou nenhum. A
 * chave é a mensagem que perguntou, e uma pergunta não marca duas vezes.
 */
export async function carryOut(desk: Desk, pending: Pending, tell: Tell): Promise<void> {
  const { tenantId, customer: actor, catalog, now } = desk;
  const { timezone } = catalog.business;
  const key = { scope: `whatsapp.${pending.kind}`, key: pending.messageId };
  const telling = (newsOf: (appointment: AppointmentSummary) => string) => ({
    tenantId,
    actor,
    authorize: mustOwn(desk),
    source: "whatsapp" as const,
    afterwards: (db: TenantDb, appointment: AppointmentSummary) => tell(db, newsOf(appointment)),
  });

  switch (pending.kind) {
    case "book": {
      const { serviceId, professionalId, startsAt, priceCents: expectedPriceCents } = pending;
      const wish = { serviceId, professionalId, startsAt, expectedPriceCents };
      const customer = { id: actor.id };
      const change = telling(
        (booked) =>
          `Marcado: ${describe(booked, timezone)}, ${formatPrice(booked.priceCents)}. Se precisar mudar, é só escrever por aqui.`,
      );
      await bookAppointment({ ...change, ...wish, customer }, key, now);
      return;
    }
    case "reschedule": {
      const { appointmentId, professionalId, startsAt } = pending;
      const change = telling((moved) => `Remarcado: ${describe(moved, timezone)}.`);
      const wish = { appointmentId, professionalId, startsAt };
      await rescheduleAppointment({ ...change, ...wish }, key, now);
      return;
    }
    case "cancel": {
      const { appointmentId } = pending;
      const change = telling(
        (cancelled) =>
          `Cancelado: ${describe(cancelled, timezone)}. Quando quiser marcar de novo, é só escrever.`,
      );
      await cancelAppointment({ ...change, appointmentId }, now);
      return;
    }
    case "attendance": {
      const { appointmentId } = pending;
      const change = telling(
        (confirmed) => `Presença confirmada: ${describe(confirmed, timezone)}. Até lá!`,
      );
      await confirmAttendance({ ...change, appointmentId }, now);
      return;
    }
    case "offer": {
      const { offerId, priceCents: expectedPriceCents } = pending;
      const change = telling(
        (accepted) =>
          `O horário é seu: ${describe(accepted, timezone)}, ${formatPrice(accepted.priceCents)}.`,
      );
      await acceptOffer({ ...change, offerId, expectedPriceCents }, key, now);
    }
  }
}

/** O "não" a uma vaga: ele continua esperando, e o horário passa ao próximo. */
export const passOffer = (desk: Desk, { offerId }: Offered, tell: Tell): Promise<void> =>
  declineOffer(
    {
      tenantId: desk.tenantId,
      offerId,
      actor: desk.customer,
      authorize: mustOwn(desk),
      afterwards: (db) => tell(db, "Tudo bem. Você continua na lista de espera."),
    },
    desk.now,
  );

/** O "não" às outras perguntas: nada muda na agenda, e ele escolhe outro caminho. */
export function turnDown(pending: Exclude<Pending, Offered>, plan: Plan): Reply {
  switch (pending.kind) {
    case "book":
    case "reschedule":
      return ask(
        pending.kind === "book"
          ? "Tudo bem, nada foi marcado. O que você prefere?"
          : "Tudo bem, seu horário continua como estava. O que você prefere?",
        [
          ["Outro horário no mesmo dia", { ...plan, time: undefined }],
          ["Outro dia", { ...plan, date: undefined, time: undefined }],
          HUMAN,
        ],
        // Quem escreve em vez de escolher o número continua de onde estava.
        { ...plan, time: undefined },
      );
    case "cancel":
      return { text: "Tudo bem, seu horário continua marcado.", next: {} };
    case "attendance":
      return offerChange(pending.appointmentId);
  }
}

/** Quem não pode vir remarca ou cancela. Sem o ID, ele ainda vai dizer qual horário é. */
export const offerChange = (appointmentId?: string): Reply =>
  ask("Tudo bem. O que você prefere?", [
    ["Remarcar", { goal: "reschedule", appointmentId }],
    ["Cancelar", { goal: "cancel", appointmentId }],
    HUMAN,
  ]);

/** A pergunta do lembrete ou da vaga, feita de novo. Nulo se ela perdeu o sentido. */
export async function askAgain(
  { tenantId, customer, catalog, now }: Desk,
  notice: Notice,
): Promise<Reply | null> {
  const { timezone } = catalog.business;
  if (notice.kind === "attendance") {
    const upcoming = await listUpcomingAppointments(tenantId, customer.id, now);
    const appointment = upcoming.find(({ id }) => id === notice.appointmentId);
    return (
      (appointment && {
        text: `Podemos contar com você? ${describe(appointment, timezone)}.\nResponda SIM ou NÃO.`,
        next: { question: notice },
      }) ??
      null
    );
  }

  const offer = await describeOffer(tenantId, notice.offerId);
  if (!offer.isOpen || offer.expiresAt <= now) return null;
  const { priceCents } = offer.service;
  return {
    text: `Abriu um horário: ${describe(offer, timezone)}, ${formatPrice(priceCents)}. Quer ficar com ele?\nResponda SIM ou NÃO até as ${formatTime(offer.expiresAt, timezone)}.`,
    next: { question: { ...notice, priceCents } },
  };
}
