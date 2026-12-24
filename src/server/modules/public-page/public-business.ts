import { withSystem } from "@/server/platform/db";

/** O negócio dono do link público. */
export interface PublicBusiness {
  tenantId: string;
  slug: string;
  name: string;
}

/** Nulo também para o suspenso: o link dele sai do ar. */
export async function findPublicBusiness(slug: string): Promise<PublicBusiness | null> {
  const tenant = await withSystem((db) =>
    db.tenant.findUnique({ where: { slug, status: "active" }, select: { id: true, name: true } }),
  );
  return tenant && { tenantId: tenant.id, slug, name: tenant.name };
}
