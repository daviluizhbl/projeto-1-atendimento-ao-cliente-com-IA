import type { TenantDb } from "@/server/platform/db";

/** O fuso e as políticas de agenda de um negócio. */
export interface Business {
  tenantId: string;
  timezone: string;
  slotStepMinutes: number;
  cancelMinNoticeMinutes: number;
  rescheduleMinNoticeMinutes: number;
  waitlistOfferMinutes: number;
}

/** Lido na transação de cada pedido: mudar uma política vale já para o próximo. */
export async function loadBusiness(db: TenantDb, tenantId: string): Promise<Business> {
  const { tenant, ...policies } = await db.tenantSettings.findUniqueOrThrow({
    where: { tenantId },
    select: {
      slotStepMinutes: true,
      cancelMinNoticeMinutes: true,
      rescheduleMinNoticeMinutes: true,
      waitlistOfferMinutes: true,
      tenant: { select: { timezone: true } },
    },
  });
  return { tenantId, timezone: tenant.timezone, ...policies };
}
