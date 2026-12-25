import type { AppointmentStatus } from "@/generated/prisma/enums";
import { localDate } from "@/lib/time";
import type { TenantDb } from "@/server/platform/db";
import { loadAgendas } from "./agenda-data";
import { AGENDA_ITEM, toAgendaItem, type AgendaItem } from "./agenda-item";
import { isFree } from "./availability";
import { loadBusiness } from "./business";

// Agendamento que ficou no caminho de um bloqueio, de um turno novo ou de outra mudança na
// agenda. Ele continua valendo: decidir se remarca, cancela ou atende assim mesmo é da equipe.

/** Os que ainda vão acontecer. */
const UPCOMING: { status: { in: AppointmentStatus[] } } = {
  status: { in: ["pending_confirmation", "confirmed"] },
};
const IN_ORDER = { startsAt: "asc" } as const;

type AppointmentQuery = NonNullable<Parameters<TenantDb["appointment"]["findMany"]>[0]>;
type AppointmentFilter = NonNullable<AppointmentQuery["where"]>;

export async function listAffected(
  db: TenantDb,
  tenantId: string,
  where: AppointmentFilter,
): Promise<AgendaItem[]> {
  const affected = await db.appointment.findMany({
    where: { ...where, ...UPCOMING, tenantId },
    orderBy: IN_ORDER,
    select: AGENDA_ITEM,
  });
  return affected.map(toAgendaItem);
}

/** Os que não cabem mais no expediente destes profissionais. */
export async function findOutsideWorkingTime(
  db: TenantDb,
  tenantId: string,
  professionalIds: readonly string[],
  now: Date,
): Promise<AgendaItem[]> {
  const upcoming = await db.appointment.findMany({
    where: {
      ...UPCOMING,
      tenantId,
      professionalId: { in: [...professionalIds] },
      startsAt: { gt: now },
    },
    orderBy: IN_ORDER,
    select: { ...AGENDA_ITEM, blockedFrom: true, blockedUntil: true },
  });
  const last = upcoming.at(-1);
  if (!last) return [];

  const business = await loadBusiness(db, tenantId);
  const dateOf = (instant: Date) => localDate(instant, business.timezone);
  const agendas = await loadAgendas(db, business, professionalIds, {
    from: dateOf(now),
    to: dateOf(last.startsAt),
  });
  // Só o expediente interessa: os próprios agendamentos não contam como ocupação.
  const byProfessional = new Map(
    agendas.map((agenda) => [agenda.professionalId, { ...agenda, busy: [] }]),
  );
  return upcoming
    .filter(({ professionalId, blockedFrom, blockedUntil }) => {
      const agenda = byProfessional.get(professionalId);
      const occupied = { start: blockedFrom.getTime(), end: blockedUntil.getTime() };
      return !agenda || !isFree(agenda, occupied);
    })
    .map(toAgendaItem);
}
