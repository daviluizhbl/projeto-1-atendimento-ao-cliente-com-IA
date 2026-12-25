import type { AppointmentStatus } from "@/generated/prisma/enums";
import type { Range } from "@/lib/ranges";
import { localDatesRange, type InstantRange } from "@/lib/time";
import type { TenantDb } from "@/server/platform/db";
import { MINUTE_MS, reachableDates, type Agenda } from "./availability";
import type { Business } from "./business";

const DAY_MS = 24 * 60 * MINUTE_MS;

/** Os que ocupam horário: os mesmos da constraint appointments_no_double_booking. */
const OCCUPYING: AppointmentStatus[] = ["pending_confirmation", "confirmed", "completed"];

/** Datas locais, as duas incluídas. */
export interface DateSpan {
  from: string;
  to: string;
}

/**
 * Uma escrita por vez em cada agenda, até o fim da transação. Tudo o que muda quando alguém
 * pode atender (agendamento, bloqueio, turno) passa por aqui antes de ler a agenda.
 */
export async function lockAgendas(db: TenantDb, professionalIds: readonly string[]): Promise<void> {
  await db.$executeRaw`SELECT app.lock_agendas(${professionalIds}::uuid[])`;
}

/**
 * Atendimentos que ocupam algum pedaço do período, contando o intervalo de antes e de depois.
 * O início entra por causa do índice: o que um atendimento ocupa começa até um dia antes dele
 * e termina até dois dias depois.
 */
export const occupying = ({ start, end }: InstantRange) => ({
  startsAt: {
    gt: new Date(start.getTime() - 2 * DAY_MS),
    lt: new Date(end.getTime() + DAY_MS),
  },
  blockedFrom: { lt: end },
  blockedUntil: { gt: start },
});

/**
 * As agendas no estado atual, com o necessário para marcar qualquer horário do período. O que
 * o agendamento `except` ocupa conta como livre.
 */
export async function loadAgendas(
  db: TenantDb,
  { tenantId, timezone }: Business,
  professionalIds: readonly string[],
  { from, to }: DateSpan,
  except?: string,
): Promise<Agenda[]> {
  const dates = reachableDates(from, to);
  const [firstDate = from, lastDate = to] = [dates.at(0), dates.at(-1)];
  const period = localDatesRange(firstDate, lastDate, timezone);

  const ofProfessionals = { tenantId, professionalId: { in: [...professionalIds] } };
  const interval = { weekday: true, startMinute: true, endMinute: true };

  // Uma consulta por vez: a transação usa uma conexão só.
  const openingHours = await db.businessHour.findMany({ where: { tenantId }, select: interval });
  const closures = await db.businessClosure.findMany({
    where: { tenantId, date: { gte: new Date(firstDate), lte: new Date(lastDate) } },
    select: { date: true },
  });
  const shifts = await db.professionalShift.findMany({
    where: ofProfessionals,
    select: { professionalId: true, ...interval },
  });
  const breaks = await db.professionalBreak.findMany({
    where: ofProfessionals,
    select: { professionalId: true, ...interval },
  });
  const blocks = await db.timeBlock.findMany({
    where: {
      tenantId,
      OR: [{ professionalId: null }, { professionalId: ofProfessionals.professionalId }],
      startsAt: { lt: period.end },
      endsAt: { gt: period.start },
    },
    select: { professionalId: true, startsAt: true, endsAt: true },
  });
  const appointments = await db.appointment.findMany({
    where: {
      ...ofProfessionals,
      ...(except && { id: { not: except } }),
      status: { in: OCCUPYING },
      ...occupying(period),
    },
    select: { professionalId: true, blockedFrom: true, blockedUntil: true },
  });

  const closedDates = new Set(closures.map(({ date }) => date.toISOString().slice(0, 10)));
  return professionalIds.map((professionalId) => {
    const isTheirs = (row: { professionalId: string | null }) =>
      row.professionalId === professionalId;
    return {
      professionalId,
      timezone,
      openingHours,
      closedDates,
      shifts: shifts.filter(isTheirs),
      breaks: breaks.filter(isTheirs),
      busy: [
        ...blocks
          .filter((block) => block.professionalId === null || isTheirs(block))
          .map(({ startsAt, endsAt }) => toRange(startsAt, endsAt)),
        ...appointments
          .filter(isTheirs)
          .map(({ blockedFrom, blockedUntil }) => toRange(blockedFrom, blockedUntil)),
      ],
    };
  });
}

const toRange = (start: Date, end: Date): Range => ({ start: start.getTime(), end: end.getTime() });
