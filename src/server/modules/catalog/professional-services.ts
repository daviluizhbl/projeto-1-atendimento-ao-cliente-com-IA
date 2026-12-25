import type { TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";

/**
 * Troca quem executa um serviço. Quem chama já travou as agendas de quem entra e de quem sai.
 */
export async function linkTeam(
  db: TenantDb,
  tenantId: string,
  { serviceId }: { serviceId: string },
  professionalIds: readonly string[],
): Promise<void> {
  const found = await db.professional.count({
    where: { tenantId, id: { in: [...professionalIds] } },
  });
  if (found < professionalIds.length) throw new NotFoundError("Não encontramos este profissional.");
  await db.professionalService.deleteMany({ where: { tenantId, serviceId } });
  await db.professionalService.createMany({
    data: professionalIds.map((professionalId) => ({ tenantId, serviceId, professionalId })),
  });
}

/** O mesmo, pelo lado do profissional. */
export async function linkServices(
  db: TenantDb,
  tenantId: string,
  { professionalId }: { professionalId: string },
  serviceIds: readonly string[],
): Promise<void> {
  const found = await db.service.count({ where: { tenantId, id: { in: [...serviceIds] } } });
  if (found < serviceIds.length) throw new NotFoundError("Não encontramos este serviço.");
  await db.professionalService.deleteMany({ where: { tenantId, professionalId } });
  await db.professionalService.createMany({
    data: serviceIds.map((serviceId) => ({ tenantId, professionalId, serviceId })),
  });
}

export const unlinkedFrom = (before: readonly string[], after: readonly string[]): string[] =>
  before.filter((id) => !after.includes(id));
