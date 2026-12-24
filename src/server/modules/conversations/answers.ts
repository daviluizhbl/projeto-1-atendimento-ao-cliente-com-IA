import { formatPrice, formatTime } from "@/lib/format";
import { confirmAttendance } from "@/server/modules/scheduling/attendance";
import { listUpcomingAppointments } from "@/server/modules/scheduling/appointments";
import { bookAppointment } from "@/server/modules/scheduling/book";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import {
  acceptOffer,
  declineOffer,
  describeOffer,
} from "@/server/modules/scheduling/waitlist/offers";
import { NotFoundError } from "@/server/platform/errors";
import { ask, describe, HUMAN, type Desk, type Reply } from "./flow";
import type { Pending, Plan, Question } from "./state";

/** O que o negócio perguntou por conta própria: não faz parte de um plano do cliente. */
export type NoticeKind = { kind: "attendance" | "offer" };

export const isNotice = (pending: Pending): pending is Extract<Pending, NoticeKind> =>
  pending.kind === "attendance" || pending.kind === "offer";

const mustOwn =
  ({ customer }: Desk) =>
  ({ customerId }: { customerId: string }): void => {
    if (customerId !== customer.id) throw new NotFoundError();
  };

/**
 * O cliente disse "sim". É o único lugar da conversa que muda a agenda, e só com os dados que
 * estavam na pergunta. Quem confere se ainda dá é o mesmo código do painel e da página pública.
 *
 * A chave é a mensagem que perguntou: se o worker morrer depois daqui, a nova tentativa não
 * marca de novo.
 */
export async function carryOut(desk: Desk, pending: Pending): Promise<string> {
  const { tenantId, customer: actor, catalog, now } = desk;
  const { timezone } = catalog.business;
  const key = { scope: `whatsapp.${pending.kind}:${actor.id}`, key: pending.messageId };
  const common = { tenantId, actor, authorize: mustOwn(desk), source: "whatsapp" as const };

  switch (pending.kind) {
    case "book": {
      const { serviceId, professionalId, startsAt, priceCents: expectedPriceCents } = pending;
      const wish = { serviceId, professionalId, startsAt, expectedPriceCents };
      const customer = { id: actor.id };
      const booked = await bookAppointment({ ...common, ...wish, customer }, key, now);
      return `Marcado: ${describe(booked, timezone)}, ${formatPrice(booked.priceCents)}. Se precisar mudar, é só escrever por aqui.`;
    }
    case "reschedule": {
      const { appointmentId, professionalId, startsAt } = pending;
      const wish = { appointmentId, professionalId, startsAt };
      const moved = await rescheduleAppointment({ ...common, ...wish }, key, now);
      return `Remarcado: ${describe(moved, timezone)}.`;
    }
    case "cancel": {
      const { appointmentId } = pending;
      const cancelled = await cancelAppointment({ ...common, appointmentId }, now);
      return `Cancelado: ${describe(cancelled, timezone)}. Quando quiser marcar de novo, é só escrever.`;
    }
    case "attendance": {
      const { appointmentId } = pending;
      const confirmed = await confirmAttendance({ ...common, appointmentId }, now);
      return `Presença confirmada: ${describe(confirmed, timezone)}. Até lá!`;
    }
    case "offer": {
      const { offerId, priceCents: expectedPriceCents } = pending;
      const accepted = await acceptOffer({ ...common, offerId, expectedPriceCents }, key, now);
      return `O horário é seu: ${describe(accepted, timezone)}, ${formatPrice(accepted.priceCents)}.`;
    }
  }
}

/** O cliente disse "não": nada muda na agenda, e ele escolhe outro caminho. */
export async function turnDown(
  desk: Desk,
  pending: Pending,
  plan: Plan = { goal: "book" },
): Promise<Reply> {
  const { tenantId, customer: actor } = desk;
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
      );
    case "cancel":
      return { text: "Tudo bem, seu horário continua marcado.", next: {} };
    case "attendance": {
      const { appointmentId } = pending;
      return ask("Tudo bem. O que você prefere?", [
        ["Remarcar", { goal: "reschedule", appointmentId }],
        ["Cancelar", { goal: "cancel", appointmentId }],
        HUMAN,
      ]);
    }
    case "offer":
      await declineOffer(
        { tenantId, offerId: pending.offerId, actor, authorize: mustOwn(desk) },
        desk.now,
      );
      return { text: "Tudo bem. Você continua na lista de espera.", next: {} };
  }
}

/** A pergunta do lembrete ou da vaga, feita de novo. Nulo se ela perdeu o sentido. */
export async function askAgain(
  { tenantId, customer, catalog, now }: Desk,
  notice: Extract<Question, NoticeKind>,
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
