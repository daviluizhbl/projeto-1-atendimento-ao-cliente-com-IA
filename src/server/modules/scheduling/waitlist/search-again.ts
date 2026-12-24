import type { TenantDb } from "@/server/platform/db";
import { offerOpenTime } from "./offer-open-time";

/** Procura na janela inteira de quem voltou a esperar, em todas as agendas que servem. */
export async function searchAgain(
  db: TenantDb,
  tenantId: string,
  entryId: string,
  now: Date,
): Promise<void> {
  const entry = await db.waitlistEntry.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: entryId } },
    select: { serviceId: true, professionalId: true, earliestAt: true, latestAt: true },
  });
  const { serviceId, professionalId, earliestAt: from, latestAt: until } = entry;
  const links = await db.professionalService.findMany({
    where: { tenantId, serviceId, ...(professionalId && { professionalId }) },
    select: { professionalId: true },
  });
  const professionalIds = links.map((link) => link.professionalId);
  await offerOpenTime(db, tenantId, { professionalIds, entryId, from, until }, now);
}
