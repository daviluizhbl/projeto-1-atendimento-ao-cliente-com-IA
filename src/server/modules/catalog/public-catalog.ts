import { withTenant } from "@/server/platform/db";

export interface PublicCatalog {
  business: {
    name: string;
    phone: string | null;
    address: string | null;
    paymentMethods: string | null;
    timezone: string;
    cancelMinNoticeMinutes: number;
    rescheduleMinNoticeMinutes: number;
  };
  services: {
    id: string;
    name: string;
    description: string | null;
    durationMinutes: number;
    priceCents: number;
    maxAdvanceDays: number;
    professionals: { id: string; name: string }[];
  }[];
}

/** O que qualquer visitante do link público pode ver. Só o que dá para marcar. */
export function describeCatalog(tenantId: string): Promise<PublicCatalog> {
  return withTenant(tenantId, async (db) => {
    const { tenant, ...policies } = await db.tenantSettings.findUniqueOrThrow({
      where: { tenantId },
      select: {
        cancelMinNoticeMinutes: true,
        rescheduleMinNoticeMinutes: true,
        tenant: {
          select: { name: true, phone: true, address: true, paymentMethods: true, timezone: true },
        },
      },
    });
    const byActive = { professional: { active: true } };
    const services = await db.service.findMany({
      where: { tenantId, active: true, professionals: { some: byActive } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        description: true,
        durationMinutes: true,
        priceCents: true,
        maxAdvanceDays: true,
        professionals: {
          where: byActive,
          orderBy: { professional: { name: "asc" } },
          select: { professional: { select: { id: true, name: true } } },
        },
      },
    });
    return {
      business: { ...tenant, ...policies },
      services: services.map(({ professionals, ...service }) => ({
        ...service,
        professionals: professionals.map(({ professional }) => professional),
      })),
    };
  });
}
