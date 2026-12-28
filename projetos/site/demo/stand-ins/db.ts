import type { TenantDb } from "@/server/platform/db";
import type { MemoryDb } from "../memory-db.ts";

// No lugar do Postgres (src/server/platform/db). Quem monta a demonstração escolhe o banco.

let database: MemoryDb | null = null;
export const chooseDatabase = (chosen: MemoryDb): void => {
  database = chosen;
};

/** Há um negócio só: não há o que isolar. */
export const withTenant = <T>(
  _tenantId: string,
  work: (db: TenantDb) => Promise<T>,
): Promise<T> => {
  if (!database) throw new Error("Falta escolher o banco da demonstração.");
  return database.transaction(work);
};
