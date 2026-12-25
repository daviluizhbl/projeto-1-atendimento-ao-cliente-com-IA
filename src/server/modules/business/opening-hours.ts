import type { ClosureKind } from "@/generated/prisma/enums";
import { localDate, localDatesRange } from "@/lib/time";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { listAffected } from "@/server/modules/scheduling/affected";
import { lockAgendas, occupying } from "@/server/modules/scheduling/agenda-data";
import type { AgendaItem } from "@/server/modules/scheduling/agenda-item";
import type { WeeklyInterval } from "@/server/modules/scheduling/availability";
import { loadBusiness } from "@/server/modules/scheduling/business";
import { changeWorkingTime, listProfessionalIds } from "@/server/modules/scheduling/working-time";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { refuseDuplicate } from "@/server/platform/db/errors";
import { NotFoundError, ValidationError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import { lockSettings } from "./lock-settings";

export interface Closure {
  id: string;
  /** Data local, AAAA-MM-DD. */
  date: string;
  kind: ClosureKind;
  name: string;
}

const INTERVAL = { weekday: true, startMinute: true, endMinute: true } as const;
const CLOSURE = { id: true, date: true, kind: true, name: true } as const;

export const getOpeningHours = (tenantId: string): Promise<WeeklyInterval[]> =>
  withTenant(tenantId, (db) => readHours(db, tenantId));

/** Troca a semana inteira. Devolve os agendamentos futuros que ficaram fora dela. */
export function replaceOpeningHours(
  tenantId: string,
  hours: WeeklyInterval[],
  actor: Actor,
  now = new Date(),
): Promise<{ hours: WeeklyInterval[]; affected: AgendaItem[] }> {
  return withTenant(tenantId, async (db) => {
    const team = await listProfessionalIds(db, tenantId);
    const affected = await changeWorkingTime(db, tenantId, team, now, async () => {
      await lockSettings(db, tenantId);
      const before = await readHours(db, tenantId);
      await db.businessHour.deleteMany({ where: { tenantId } });
      await db.businessHour.createMany({ data: hours.map((open) => ({ tenantId, ...open })) });
      await recordAudit(db, tenantId, actor, {
        entityType: "business",
        entityId: tenantId,
        action: "hours_changed",
        before: { hours: before },
        after: { hours },
      });
    });
    return { hours: await readHours(db, tenantId), affected };
  });
}

/** De `from` em diante: o que já passou não muda mais nada. */
export const listClosures = (tenantId: string, from: string): Promise<Closure[]> =>
  withTenant(tenantId, async (db) => {
    const closures = await db.businessClosure.findMany({
      where: { tenantId, date: { gte: new Date(from) } },
      orderBy: { date: "asc" },
      select: CLOSURE,
    });
    return closures.map(toClosure);
  });

/** Fecha um dia inteiro. Devolve os agendamentos que estavam nele. */
export function createClosure(
  tenantId: string,
  { date, kind, name }: Omit<Closure, "id">,
  actor: Actor,
  key: RequestKey,
  now = new Date(),
): Promise<{ closure: Closure; affected: AgendaItem[] }> {
  const request = { date, kind, name };
  const creation = withTenant(tenantId, async (db) => {
    const { timezone } = await loadBusiness(db, tenantId);
    const id = await runOnce(db, { tenantId, ...key, request }, now, async () => {
      if (date < localDate(now, timezone)) {
        throw new ValidationError({ date: ["Este dia já passou."] });
      }
      // Quem está marcando neste instante termina antes: o agendamento dele entra na lista.
      await lockAgendas(db, await listProfessionalIds(db, tenantId));
      const created = await db.businessClosure.create({
        data: { tenantId, ...request, date: new Date(date) },
        select: { id: true },
      });
      await auditClosure(db, tenantId, actor, "closure_created", { closureId: created.id, date });
      return created.id;
    });
    const thatDay = localDatesRange(date, date, timezone);
    return {
      closure: await findClosure(db, tenantId, id),
      affected: await listAffected(db, tenantId, occupying(thatDay)),
    };
  });
  return refuseDuplicate("date", "Este dia já está marcado como fechado.", creation);
}

/** O dia volta a abrir, e a lista de espera fica sabendo. */
export function deleteClosure(
  tenantId: string,
  id: string,
  actor: Actor,
  now = new Date(),
): Promise<void> {
  return withTenant(tenantId, async (db) => {
    const team = await listProfessionalIds(db, tenantId);
    await changeWorkingTime(db, tenantId, team, now, async () => {
      const { date } = await findClosure(db, tenantId, id);
      await db.businessClosure.deleteMany({ where: { tenantId, id } });
      await auditClosure(db, tenantId, actor, "closure_deleted", { closureId: id, date });
    });
  });
}

const auditClosure = (
  db: TenantDb,
  tenantId: string,
  actor: Actor,
  action: string,
  closure: { closureId: string; date: string },
): Promise<void> =>
  recordAudit(db, tenantId, actor, {
    entityType: "business",
    entityId: tenantId,
    action,
    after: closure,
  });

const readHours = (db: TenantDb, tenantId: string): Promise<WeeklyInterval[]> =>
  db.businessHour.findMany({
    where: { tenantId },
    orderBy: [{ weekday: "asc" }, { startMinute: "asc" }],
    select: INTERVAL,
  });

async function findClosure(db: TenantDb, tenantId: string, id: string): Promise<Closure> {
  const closure = await db.businessClosure.findFirst({
    where: { tenantId, id },
    select: CLOSURE,
  });
  if (!closure) throw new NotFoundError("Não encontramos este dia fechado.");
  return toClosure(closure);
}

const toClosure = ({ date, ...closure }: Omit<Closure, "date"> & { date: Date }): Closure => ({
  ...closure,
  date: date.toISOString().slice(0, 10),
});
