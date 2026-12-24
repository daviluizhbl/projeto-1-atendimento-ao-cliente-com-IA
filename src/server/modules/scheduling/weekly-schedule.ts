import { randomUUID } from "node:crypto";
import { addDays } from "date-fns";
import { localDate } from "@/lib/time";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import { AFFECTED, type AffectedAppointment } from "./affected";
import { loadAgendas, lockAgendas } from "./agenda-data";
import { isFree, type WeeklyInterval } from "./availability";
import { loadBusiness } from "./business";
import { publishRelease } from "./release";

export interface WeeklySchedule {
  shifts: WeeklyInterval[];
  breaks: (WeeklyInterval & { label: string | null })[];
}

/** Mais longe que qualquer janela da lista de espera. */
const RELEASED_DAYS = 366;

const INTERVAL = { weekday: true, startMinute: true, endMinute: true } as const;
const IN_ORDER = [{ weekday: "asc" as const }, { startMinute: "asc" as const }];

export function getWeeklySchedule(
  tenantId: string,
  professionalId: string,
): Promise<WeeklySchedule> {
  return withTenant(tenantId, async (db) => {
    await requireProfessional(db, tenantId, professionalId);
    return readSchedule(db, tenantId, professionalId);
  });
}

/**
 * Troca turnos e pausas da semana inteira. Devolve os agendamentos futuros que não cabem no
 * novo expediente.
 */
export function replaceWeeklySchedule(
  tenantId: string,
  professionalId: string,
  schedule: WeeklySchedule,
  actor: Actor,
  now = new Date(),
): Promise<{ schedule: WeeklySchedule; affected: AffectedAppointment[] }> {
  return withTenant(tenantId, async (db) => {
    await requireProfessional(db, tenantId, professionalId);
    await lockAgendas(db, [professionalId]);

    const mine = { tenantId, professionalId };
    const before = await readSchedule(db, tenantId, professionalId);
    await db.professionalShift.deleteMany({ where: mine });
    await db.professionalBreak.deleteMany({ where: mine });
    await db.professionalShift.createMany({
      data: schedule.shifts.map((shift) => ({ ...mine, ...shift })),
    });
    await db.professionalBreak.createMany({
      data: schedule.breaks.map((pause) => ({ ...mine, ...pause })),
    });

    const until = addDays(now, RELEASED_DAYS);
    const occupant = `weekly_schedule:${randomUUID()}`;
    await publishRelease(db, tenantId, [{ professionalId, from: now, until, occupant }], now);
    await recordAudit(db, tenantId, actor, {
      entityType: "professional",
      entityId: professionalId,
      action: "schedule_changed",
      before: hoursOf(before),
      after: hoursOf(schedule),
    });
    return {
      schedule: await readSchedule(db, tenantId, professionalId),
      affected: await findOutsideWorkingTime(db, tenantId, professionalId, now),
    };
  });
}

async function requireProfessional(db: TenantDb, tenantId: string, id: string): Promise<void> {
  const professional = await db.professional.findUnique({
    where: { tenantId_id: { tenantId, id } },
    select: { id: true },
  });
  if (!professional) throw new NotFoundError("Não encontramos este profissional.");
}

async function readSchedule(
  db: TenantDb,
  tenantId: string,
  professionalId: string,
): Promise<WeeklySchedule> {
  const where = { tenantId, professionalId };
  return {
    shifts: await db.professionalShift.findMany({ where, select: INTERVAL, orderBy: IN_ORDER }),
    breaks: await db.professionalBreak.findMany({
      where,
      select: { ...INTERVAL, label: true },
      orderBy: IN_ORDER,
    }),
  };
}

async function findOutsideWorkingTime(
  db: TenantDb,
  tenantId: string,
  professionalId: string,
  now: Date,
): Promise<AffectedAppointment[]> {
  const upcoming = await db.appointment.findMany({
    where: {
      tenantId,
      professionalId,
      status: { in: ["pending_confirmation", "confirmed"] },
      startsAt: { gt: now },
    },
    orderBy: { startsAt: "asc" },
    select: { ...AFFECTED, blockedFrom: true, blockedUntil: true },
  });
  const last = upcoming.at(-1);
  if (!last) return [];

  const business = await loadBusiness(db, tenantId);
  const dateOf = (instant: Date) => localDate(instant, business.timezone);
  const agendas = await loadAgendas(db, business, [professionalId], {
    from: dateOf(now),
    to: dateOf(last.startsAt),
  });
  return upcoming
    .filter(({ blockedFrom, blockedUntil }) => {
      const occupied = { start: blockedFrom.getTime(), end: blockedUntil.getTime() };
      // Só o expediente interessa: os próprios agendamentos não contam como ocupação.
      return !agendas.some((agenda) => isFree({ ...agenda, busy: [] }, occupied));
    })
    .map(({ id, startsAt, endsAt, status }) => ({ id, professionalId, startsAt, endsAt, status }));
}

/** O nome da pausa fica de fora da auditoria: é texto livre. */
const hoursOf = ({ shifts, breaks }: WeeklySchedule) => ({
  shifts,
  breaks: breaks.map(({ weekday, startMinute, endMinute }) => ({
    weekday,
    startMinute,
    endMinute,
  })),
});
