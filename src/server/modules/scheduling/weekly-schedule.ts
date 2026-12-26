import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import type { AgendaItem } from "./agenda-item";
import type { WeeklyInterval } from "./availability";
import { changeWorkingTime } from "./working-time";

export interface WeeklySchedule {
  shifts: WeeklyInterval[];
  breaks: (WeeklyInterval & { label: string | null })[];
}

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
): Promise<{ schedule: WeeklySchedule; affected: AgendaItem[] }> {
  return withTenant(tenantId, async (db) => {
    await requireProfessional(db, tenantId, professionalId);
    const affected = await changeWorkingTime(db, tenantId, [professionalId], now, async () => {
      const before = await readSchedule(db, tenantId, professionalId);
      await writeSchedule(db, tenantId, professionalId, schedule);
      await recordAudit(db, tenantId, actor, {
        entityType: "professional",
        entityId: professionalId,
        action: "schedule_changed",
        before: hoursOf(before),
        after: hoursOf(schedule),
      });
    });
    return { schedule: await readSchedule(db, tenantId, professionalId), affected };
  });
}

/** Quem chama já travou a agenda. */
export async function writeSchedule(
  db: TenantDb,
  tenantId: string,
  professionalId: string,
  { shifts, breaks }: WeeklySchedule,
): Promise<void> {
  const mine = { tenantId, professionalId };
  await db.professionalShift.deleteMany({ where: mine });
  await db.professionalBreak.deleteMany({ where: mine });
  await db.professionalShift.createMany({ data: shifts.map((shift) => ({ ...mine, ...shift })) });
  await db.professionalBreak.createMany({ data: breaks.map((pause) => ({ ...mine, ...pause })) });
}

export async function requireProfessional(
  db: TenantDb,
  tenantId: string,
  id: string,
): Promise<void> {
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

/** O nome da pausa fica de fora da auditoria: é texto livre. */
const hoursOf = ({ shifts, breaks }: WeeklySchedule) => ({
  shifts,
  breaks: breaks.map(({ weekday, startMinute, endMinute }) => ({
    weekday,
    startMinute,
    endMinute,
  })),
});
