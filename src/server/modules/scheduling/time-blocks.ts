import type { InstantRange } from "@/lib/time";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { NotFoundError, ValidationError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import { AFFECTED, type AffectedAppointment } from "./affected";
import { lockAgendas, occupying } from "./agenda-data";
import { publishRelease } from "./release";

export interface TimeBlock {
  id: string;
  /** Nulo: vale para o negócio inteiro. */
  professionalId: string | null;
  startsAt: Date;
  endsAt: Date;
  reason: string | null;
}

const FIELDS = {
  id: true,
  professionalId: true,
  startsAt: true,
  endsAt: true,
  reason: true,
} as const;

interface NewTimeBlock extends Omit<TimeBlock, "id"> {
  tenantId: string;
  actor: Actor;
}

/** Fecha um pedaço da agenda para novos agendamentos. */
export function createTimeBlock(
  { tenantId, actor, ...block }: NewTimeBlock,
  key: RequestKey,
  now = new Date(),
): Promise<{ block: TimeBlock; affected: AffectedAppointment[] }> {
  return withTenant(tenantId, async (db) => {
    const id = await runOnce(db, { tenantId, ...key, request: block }, now, async () => {
      // Quase sempre é a data errada, e quem pediu acharia que a agenda está fechada.
      if (block.endsAt <= now) throw new ValidationError({ endsAt: ["Este período já passou."] });
      // Quem está marcando neste instante termina antes: o agendamento dele entra na lista.
      await lockAgendas(db, await blockedProfessionals(db, tenantId, block.professionalId));
      const created = await db.timeBlock.create({ data: { tenantId, ...block } });
      await recordAudit(db, tenantId, actor, {
        entityType: "time_block",
        entityId: created.id,
        action: "created",
        after: scheduleFieldsOf(created),
      });
      return created.id;
    });
    const created = await findTimeBlock(db, tenantId, id);
    return { block: created, affected: await findAffected(db, tenantId, created) };
  });
}

/** Reabre o horário e avisa a lista de espera. */
export function deleteTimeBlock(
  tenantId: string,
  id: string,
  actor: Actor,
  authorize: (block: TimeBlock) => void,
  now = new Date(),
): Promise<void> {
  return withTenant(tenantId, async (db) => {
    const block = await findTimeBlock(db, tenantId, id);
    authorize(block);
    const professionalIds = await blockedProfessionals(db, tenantId, block.professionalId);
    await lockAgendas(db, professionalIds);

    // Dois pedidos ao mesmo tempo: só o primeiro remove.
    const { count } = await db.timeBlock.deleteMany({ where: { tenantId, id } });
    if (count === 0) return;
    await publishRelease(
      db,
      tenantId,
      professionalIds.map((professionalId) => ({
        professionalId,
        from: block.startsAt,
        until: block.endsAt,
        occupant: `time_block:${id}`,
      })),
      now,
    );
    await recordAudit(db, tenantId, actor, {
      entityType: "time_block",
      entityId: id,
      action: "deleted",
      before: scheduleFieldsOf(block),
    });
  });
}

/** Bloqueios que tocam o período: todos, ou os de um profissional e os do negócio inteiro. */
export function listTimeBlocks(
  tenantId: string,
  { start, end }: InstantRange,
  professionalId: string | null,
): Promise<TimeBlock[]> {
  return withTenant(tenantId, (db) =>
    db.timeBlock.findMany({
      where: {
        tenantId,
        startsAt: { lt: end },
        endsAt: { gt: start },
        ...(professionalId !== null && { OR: [{ professionalId }, { professionalId: null }] }),
      },
      orderBy: { startsAt: "asc" },
      select: FIELDS,
    }),
  );
}

async function findTimeBlock(db: TenantDb, tenantId: string, id: string): Promise<TimeBlock> {
  const block = await db.timeBlock.findFirst({ where: { tenantId, id }, select: FIELDS });
  if (!block) throw new NotFoundError("Não encontramos este bloqueio.");
  return block;
}

/** Quem o bloqueio atinge: o profissional informado, que precisa existir, ou todos. */
async function blockedProfessionals(
  db: TenantDb,
  tenantId: string,
  professionalId: string | null,
): Promise<string[]> {
  const professionals = await db.professional.findMany({
    where: { tenantId, ...(professionalId && { id: professionalId }) },
    select: { id: true },
  });
  if (professionalId && professionals.length === 0) {
    throw new NotFoundError("Não encontramos este profissional.");
  }
  return professionals.map(({ id }) => id);
}

const findAffected = (
  db: TenantDb,
  tenantId: string,
  { professionalId, startsAt, endsAt }: TimeBlock,
): Promise<AffectedAppointment[]> =>
  db.appointment.findMany({
    where: {
      tenantId,
      ...(professionalId && { professionalId }),
      status: { in: ["pending_confirmation", "confirmed"] },
      ...occupying({ start: startsAt, end: endsAt }),
    },
    orderBy: { startsAt: "asc" },
    select: AFFECTED,
  });

/** O motivo fica de fora da auditoria: é texto livre e pode citar alguém. */
const scheduleFieldsOf = ({ professionalId, startsAt, endsAt }: TimeBlock) => ({
  professionalId,
  startsAt,
  endsAt,
});
