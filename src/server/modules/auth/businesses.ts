import { createToken, sha256 } from "@/server/platform/crypto";
import { withSystem } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";

export interface BusinessOption {
  tenantId: string;
  name: string;
}

const OPEN_TO = (userId: string) => ({
  userId,
  disabledAt: null,
  tenant: { status: "active" as const },
});

/** Os negócios em que a pessoa pode entrar. */
export const listBusinesses = (userId: string): Promise<BusinessOption[]> =>
  withSystem(async (db) => {
    const memberships = await db.membership.findMany({
      where: OPEN_TO(userId),
      orderBy: { createdAt: "asc" },
      select: { tenantId: true, tenant: { select: { name: true } } },
    });
    return memberships.map(({ tenantId, tenant }) => ({ tenantId, name: tenant.name }));
  });

/**
 * Leva a sessão para outro negócio da mesma pessoa e devolve o token novo do cookie. É a mesma
 * sessão, com o prazo que ela já tinha: trocar de negócio não a faz durar mais.
 */
export const switchBusiness = (
  sessionToken: string,
  userId: string,
  tenantId: string,
): Promise<string> =>
  withSystem(async (db) => {
    const membership = await db.membership.findFirst({
      where: { ...OPEN_TO(userId), tenantId },
      select: { id: true },
    });
    if (!membership) throw new NotFoundError("Não encontramos este negócio.");
    const token = createToken();
    const { count } = await db.session.updateMany({
      where: { tokenHash: sha256(sessionToken), userId },
      data: { tenantId, tokenHash: sha256(token) },
    });
    // Saiu em outra aba neste instante.
    if (count === 0) throw new NotFoundError("Sua sessão terminou. Entre novamente.");
    return token;
  });
