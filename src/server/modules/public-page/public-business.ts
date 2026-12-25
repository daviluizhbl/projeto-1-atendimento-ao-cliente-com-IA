import { withSystem } from "@/server/platform/db";

/** O negócio dono do link público. */
export interface PublicBusiness {
  tenantId: string;
  /** O endereço de hoje, que pode não ser o do link. */
  slug: string;
  name: string;
}

/**
 * Pelo endereço de hoje ou por um antigo: o link impresso no cartão não pode morrer, nem levar a
 * outro negócio. Nulo também para o suspenso: o link dele sai do ar.
 */
export async function findPublicBusiness(slug: string): Promise<PublicBusiness | null> {
  const found = await withSystem((db) =>
    db.tenantSlug.findUnique({
      where: { slug, tenant: { status: "active" } },
      select: { tenant: { select: { id: true, slug: true, name: true } } },
    }),
  );
  return found && { tenantId: found.tenant.id, slug: found.tenant.slug, name: found.tenant.name };
}
