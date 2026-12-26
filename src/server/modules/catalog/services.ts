import type { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { listAffected } from "@/server/modules/scheduling/affected";
import { lockAgendas } from "@/server/modules/scheduling/agenda-data";
import type { AgendaItem } from "@/server/modules/scheduling/agenda-item";
import { listProfessionalIds, releaseAgendas } from "@/server/modules/scheduling/working-time";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { refuseDuplicate } from "@/server/platform/db/errors";
import { NotFoundError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import type { serviceBody, serviceChanges } from "./input";
import { linkTeam, unlinkedFrom } from "./professional-services";

export type ServiceInput = z.infer<typeof serviceBody>;

export interface Service extends ServiceInput {
  id: string;
}

const FIELDS = {
  id: true,
  name: true,
  description: true,
  durationMinutes: true,
  priceCents: true,
  bufferBeforeMinutes: true,
  bufferAfterMinutes: true,
  minAdvanceMinutes: true,
  maxAdvanceDays: true,
  active: true,
  professionals: { select: { professionalId: true } },
} as const;

/** Todos, inclusive os que saíram do catálogo: eles voltam por aqui. */
export const listServices = (tenantId: string): Promise<Service[]> =>
  withTenant(tenantId, async (db) => {
    const services = await db.service.findMany({
      where: { tenantId },
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: FIELDS,
    });
    return services.map(toService);
  });

export function createService(
  tenantId: string,
  { professionalIds, ...fields }: ServiceInput,
  actor: Actor,
  key: RequestKey,
  now = new Date(),
): Promise<Service> {
  const request = { ...fields, professionalIds };
  const creation = withTenant(tenantId, async (db) => {
    const id = await runOnce(db, { tenantId, ...key, request }, now, async () => {
      const created = await db.service.create({
        data: { tenantId, ...fields },
        select: { id: true },
      });
      await linkTeam(db, tenantId, { serviceId: created.id }, { add: professionalIds });
      await recordAudit(db, tenantId, actor, {
        entityType: "service",
        entityId: created.id,
        action: "created",
        after: auditedFields(request),
      });
      return created.id;
    });
    return findService(db, tenantId, id);
  });
  return refuseDuplicate("name", "Já existe um serviço com este nome.", creation);
}

/**
 * O que não veio fica como está, e o que já está marcado continua com a duração e o preço
 * combinados. Devolve os agendamentos futuros que perderam quem os atenderia, ou o próprio
 * serviço.
 */
export function updateService(
  tenantId: string,
  id: string,
  { professionals, ...fields }: z.infer<typeof serviceChanges>,
  actor: Actor,
  now = new Date(),
): Promise<{ service: Service; affected: AgendaItem[] }> {
  const update = withTenant(tenantId, async (db) => {
    // A equipe inteira: quem executa este serviço também pode estar mudando agora.
    await lockAgendas(db, await listProfessionalIds(db, tenantId));

    const before = await findService(db, tenantId, id);
    await db.service.update({ where: { tenantId_id: { tenantId, id } }, data: fields });
    await linkTeam(db, tenantId, { serviceId: id }, professionals);
    const service = await findService(db, tenantId, id);
    await releaseAgendas(db, tenantId, service.professionalIds, now);
    await recordAudit(db, tenantId, actor, {
      entityType: "service",
      entityId: id,
      action: "updated",
      before: auditedFields(before),
      after: auditedFields(service),
    });

    const removed = unlinkedFrom(before.professionalIds, service.professionalIds);
    const affected = await listAffected(db, tenantId, {
      serviceId: id,
      startsAt: { gt: now },
      ...(service.active && { professionalId: { in: removed } }),
    });
    return { service, affected };
  });
  return refuseDuplicate("name", "Já existe um serviço com este nome.", update);
}

async function findService(db: TenantDb, tenantId: string, id: string): Promise<Service> {
  const service = await db.service.findUnique({
    where: { tenantId_id: { tenantId, id } },
    select: FIELDS,
  });
  if (!service) throw new NotFoundError("Não encontramos este serviço.");
  return toService(service);
}

const toService = ({
  professionals,
  ...service
}: Omit<Service, "professionalIds"> & {
  professionals: { professionalId: string }[];
}): Service => ({
  ...service,
  professionalIds: professionals.map(({ professionalId }) => professionalId),
});

/** Nome e descrição ficam de fora da auditoria: são texto livre. */
const auditedFields = (service: ServiceInput) => ({
  durationMinutes: service.durationMinutes,
  priceCents: service.priceCents,
  bufferBeforeMinutes: service.bufferBeforeMinutes,
  bufferAfterMinutes: service.bufferAfterMinutes,
  minAdvanceMinutes: service.minAdvanceMinutes,
  maxAdvanceDays: service.maxAdvanceDays,
  active: service.active,
  professionalIds: service.professionalIds,
});
