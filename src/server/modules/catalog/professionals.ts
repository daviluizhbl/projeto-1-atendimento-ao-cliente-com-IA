import type { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { listAffected } from "@/server/modules/scheduling/affected";
import { lockAgendas } from "@/server/modules/scheduling/agenda-data";
import type { AgendaItem } from "@/server/modules/scheduling/agenda-item";
import { requireProfessional, writeSchedule } from "@/server/modules/scheduling/weekly-schedule";
import { releaseAgendas } from "@/server/modules/scheduling/working-time";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import type { professionalBody, professionalChanges } from "./input";
import { linkServices, unlinkedFrom } from "./professional-services";

export type ProfessionalInput = z.infer<typeof professionalBody>;

export interface Professional extends ProfessionalInput {
  id: string;
  /** Se alguém entra no painel como este profissional. */
  hasLogin: boolean;
}

const FIELDS = {
  id: true,
  name: true,
  active: true,
  services: { select: { serviceId: true } },
  membership: { select: { disabledAt: true } },
} as const;

/** Todos, inclusive quem saiu: o histórico aponta para eles, e eles podem voltar. */
export const listProfessionals = (tenantId: string): Promise<Professional[]> =>
  withTenant(tenantId, async (db) => {
    const professionals = await db.professional.findMany({
      where: { tenantId },
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: FIELDS,
    });
    return professionals.map(toProfessional);
  });

export const getProfessional = (tenantId: string, id: string): Promise<Professional> =>
  withTenant(tenantId, (db) => findProfessional(db, tenantId, id));

/** Começa atendendo em todo o horário do negócio: sem turno, ninguém conseguiria marcar. */
export function createProfessional(
  tenantId: string,
  { serviceIds, ...fields }: ProfessionalInput,
  actor: Actor,
  key: RequestKey,
  now = new Date(),
): Promise<Professional> {
  return withTenant(tenantId, async (db) => {
    const request = { ...fields, serviceIds };
    const id = await runOnce(db, { tenantId, ...key, request }, now, async () => {
      const { id: professionalId } = await db.professional.create({
        data: { tenantId, ...fields },
        select: { id: true },
      });
      await linkServices(db, tenantId, { professionalId }, { add: serviceIds });
      const shifts = await db.businessHour.findMany({
        where: { tenantId },
        select: { weekday: true, startMinute: true, endMinute: true },
      });
      await writeSchedule(db, tenantId, professionalId, { shifts, breaks: [] });
      await releaseAgendas(db, tenantId, [professionalId], now);
      await recordAudit(db, tenantId, actor, {
        entityType: "professional",
        entityId: professionalId,
        action: "created",
        after: { active: fields.active, serviceIds },
      });
      return professionalId;
    });
    return findProfessional(db, tenantId, id);
  });
}

/** O que não veio fica como está. Devolve os agendamentos futuros que ele não vai mais atender. */
export function updateProfessional(
  tenantId: string,
  id: string,
  { services, ...fields }: z.infer<typeof professionalChanges>,
  actor: Actor,
  now = new Date(),
): Promise<{ professional: Professional; affected: AgendaItem[] }> {
  return withTenant(tenantId, async (db) => {
    await requireProfessional(db, tenantId, id);
    await lockAgendas(db, [id]);

    const before = await findProfessional(db, tenantId, id);
    await db.professional.update({ where: { tenantId_id: { tenantId, id } }, data: fields });
    await linkServices(db, tenantId, { professionalId: id }, services);
    await releaseAgendas(db, tenantId, [id], now);
    const professional = await findProfessional(db, tenantId, id);
    await recordAudit(db, tenantId, actor, {
      entityType: "professional",
      entityId: id,
      action: "updated",
      before: { active: before.active, serviceIds: before.serviceIds },
      after: { active: professional.active, serviceIds: professional.serviceIds },
    });

    const affected = await listAffected(db, tenantId, {
      professionalId: id,
      startsAt: { gt: now },
      ...(professional.active && {
        serviceId: { in: unlinkedFrom(before.serviceIds, professional.serviceIds) },
      }),
    });
    return { professional, affected };
  });
}

async function findProfessional(db: TenantDb, tenantId: string, id: string): Promise<Professional> {
  const professional = await db.professional.findUnique({
    where: { tenantId_id: { tenantId, id } },
    select: FIELDS,
  });
  if (!professional) throw new NotFoundError("Não encontramos este profissional.");
  return toProfessional(professional);
}

const toProfessional = ({
  services,
  membership,
  ...professional
}: Pick<Professional, "id" | "name" | "active"> & {
  services: { serviceId: string }[];
  membership: { disabledAt: Date | null } | null;
}): Professional => ({
  ...professional,
  serviceIds: services.map(({ serviceId }) => serviceId),
  hasLogin: membership !== null && membership.disabledAt === null,
});
