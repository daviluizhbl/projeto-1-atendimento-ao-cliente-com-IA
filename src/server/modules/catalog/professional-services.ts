import type { TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";

interface LinkChanges {
  add: readonly string[];
  remove?: readonly string[];
}

/** Muda quem executa um serviço. Quem chama já travou as agendas de quem entra e de quem sai. */
export async function linkTeam(
  db: TenantDb,
  tenantId: string,
  { serviceId }: { serviceId: string },
  { add, remove = [] }: LinkChanges,
): Promise<void> {
  const found = await db.professional.count({ where: { tenantId, id: { in: [...add] } } });
  if (found < add.length) throw new NotFoundError("Não encontramos este profissional.");
  await db.professionalService.deleteMany({
    where: { tenantId, serviceId, professionalId: { in: [...remove] } },
  });
  await db.professionalService.createMany({
    data: add.map((professionalId) => ({ tenantId, serviceId, professionalId })),
    skipDuplicates: true,
  });
}

/** O mesmo, pelo lado do profissional. */
export async function linkServices(
  db: TenantDb,
  tenantId: string,
  { professionalId }: { professionalId: string },
  { add, remove = [] }: LinkChanges,
): Promise<void> {
  const found = await db.service.count({ where: { tenantId, id: { in: [...add] } } });
  if (found < add.length) throw new NotFoundError("Não encontramos este serviço.");
  await db.professionalService.deleteMany({
    where: { tenantId, professionalId, serviceId: { in: [...remove] } },
  });
  await db.professionalService.createMany({
    data: add.map((serviceId) => ({ tenantId, professionalId, serviceId })),
    skipDuplicates: true,
  });
}

export const unlinkedFrom = (before: readonly string[], after: readonly string[]): string[] =>
  before.filter((id) => !after.includes(id));
