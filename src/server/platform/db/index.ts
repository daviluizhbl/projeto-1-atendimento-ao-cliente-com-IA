import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "./client";

/** Tudo o que pertence a um negócio. Sessão fica de fora: só o login mexe nela. */
export type TenantDb = Omit<Prisma.TransactionClient, "session">;

/** O que se pode consultar antes de saber qual é o negócio. */
export type SystemDb = Pick<Prisma.TransactionClient, "tenant" | "user" | "membership" | "session">;

/**
 * Executa `work` em uma transação que só enxerga e só grava dados de `tenantId`.
 * Quem garante é o Postgres (Row Level Security), mesmo que uma consulta esqueça o filtro.
 */
export function withTenant<T>(tenantId: string, work: (db: TenantDb) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(async (tx) => {
    // `true` = vale só nesta transação, então a conexão volta limpa para o pool.
    await tx.$queryRaw`
      SELECT set_config('role', 'agendaia_tenant', true),
             set_config('app.tenant_id', ${tenantId}, true)`;
    return work(tx);
  });
}

/** Para login e validação de sessão, quando o negócio ainda não é conhecido. */
export function withSystem<T>(work: (db: SystemDb) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('role', 'agendaia_system', true)`;
    return work(tx);
  });
}
