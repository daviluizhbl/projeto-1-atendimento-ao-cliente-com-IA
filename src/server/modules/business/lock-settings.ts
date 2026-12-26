import type { TenantDb } from "@/server/platform/db";

/**
 * Quem apaga uma lista para gravar outra no lugar passa por aqui antes: dois ao mesmo tempo
 * misturariam as duas listas. Depois das agendas, na ordem das travas do projeto.
 */
export async function lockSettings(db: TenantDb, tenantId: string): Promise<void> {
  await db.$executeRaw`
    SELECT 1 FROM tenant_settings WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
}
