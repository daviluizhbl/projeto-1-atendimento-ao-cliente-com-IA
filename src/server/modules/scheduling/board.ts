import { intersectRanges, mergeRanges, subtractRanges, type Range } from "@/lib/ranges";
import { datesBetween, localDatesRange } from "@/lib/time";
import { scheduleScope, type Principal } from "@/server/modules/auth/principal";
import { withTenant } from "@/server/platform/db";
import { loadAgendas, type DateSpan } from "./agenda-data";
import type { AgendaItem } from "./agenda-item";
import { MINUTE_MS, workingTime } from "./availability";
import { loadBusiness } from "./business";
import { listAppointments } from "./list-appointments";
import { listTimeBlocks, type TimeBlock } from "./time-blocks";

/** O quadro da agenda: quem trabalha quando, o que está marcado e o que está fechado. */
export interface AgendaBoard {
  professionals: BoardProfessional[];
  appointments: AgendaItem[];
  blocks: TimeBlock[];
}

export interface BoardProfessional {
  id: string;
  name: string;
  /** Falso para quem saiu da equipe e ainda tem agendamento no período. */
  active: boolean;
  days: BoardDay[];
}

export interface BoardDay {
  /** Data local, AAAA-MM-DD. */
  date: string;
  /** Quando ele atende neste dia, já sem pausa nem dia fechado. */
  working: { startsAt: Date; endsAt: Date }[];
  /** Quanto dava para atender, sem os bloqueios, e quanto disso está marcado. */
  availableMinutes: number;
  bookedMinutes: number;
}

/** Só as agendas que a pessoa pode ver. Sem `professionalId`, todas elas. */
export async function loadBoard(
  principal: Principal,
  span: DateSpan,
  professionalId: string | null = null,
): Promise<AgendaBoard> {
  const scope = scheduleScope(principal, "read");
  if (scope.kind === "none") return { professionals: [], appointments: [], blocks: [] };
  const { tenantId, tenant } = principal;
  const only = scope.kind === "own" ? scope.professionalId : professionalId;
  const period = localDatesRange(span.from, span.to, tenant.timezone);

  const appointments = await listAppointments(tenantId, period, only);
  const blocks = await listTimeBlocks(tenantId, period, only);
  const busyIds = [...new Set(appointments.map((appointment) => appointment.professionalId))];
  const { team, agendas } = await withTenant(tenantId, async (db) => {
    const team = await db.professional.findMany({
      where: {
        tenantId,
        ...(only === null ? { OR: [{ active: true }, { id: { in: busyIds } }] } : { id: only }),
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, active: true },
    });
    const business = await loadBusiness(db, tenantId);
    const ids = team.map(({ id }) => id);
    return { team, agendas: await loadAgendas(db, business, ids, span) };
  });

  const professionals = team.map((professional) => {
    const agenda = agendas.find((each) => each.professionalId === professional.id);
    const isTheirs = (item: { professionalId: string | null }) =>
      item.professionalId === null || item.professionalId === professional.id;
    const closed = blocks.filter(isTheirs).map(toRange);
    const booked = appointments.filter(isTheirs).filter(takesTime).map(toRange);
    const days = datesBetween(span.from, span.to).map((date) => {
      const working = agenda && professional.active ? workingTime(agenda, date) : [];
      return { date, working: working.map(toInterval), ...occupancy(working, closed, booked) };
    });
    return { ...professional, days };
  });
  return { professionals, appointments, blocks };
}

/** Falta e cancelamento não encheram a agenda. */
const takesTime = ({ status }: AgendaItem): boolean =>
  status !== "cancelled" && status !== "no_show" && status !== "rescheduled";

/** Encaixe fora do expediente não conta: passaria de 100% do que dava para atender. */
function occupancy(working: Range[], closed: Range[], booked: Range[]) {
  const available = subtractRanges(working, closed);
  return {
    availableMinutes: minutesIn(available),
    bookedMinutes: minutesIn(intersectRanges(available, mergeRanges(booked))),
  };
}

const minutesIn = (ranges: readonly Range[]): number =>
  Math.round(ranges.reduce((sum, { start, end }) => sum + end - start, 0) / MINUTE_MS);

const toRange = ({ startsAt, endsAt }: { startsAt: Date; endsAt: Date }): Range => ({
  start: startsAt.getTime(),
  end: endsAt.getTime(),
});

const toInterval = ({ start, end }: Range) => ({
  startsAt: new Date(start),
  endsAt: new Date(end),
});
