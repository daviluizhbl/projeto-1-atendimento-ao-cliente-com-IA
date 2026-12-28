import type { TenantDb } from "@/server/platform/db";
import type { MemoryDb } from "../memory-db.ts";

// No lugar do Postgres (src/server/platform/db). Quem monta a demonstração escolhe o banco.

let database: MemoryDb | null = null;
let lastTurn: Promise<unknown> = Promise.resolve();

/** Usa o banco desta conversa, uma por vez: o código do produto só sabe pedir "o" banco. */
export function using<T>(chosen: MemoryDb, work: () => Promise<T>): Promise<T> {
  const turn = lastTurn.then(() => {
    database = chosen;
    return work();
  });
  // Quem espera a vez não herda o erro de quem estava na frente.
  lastTurn = turn.catch(() => undefined);
  return turn;
}

/** Há um negócio só: não há o que isolar. */
export const withTenant = <T>(
  _tenantId: string,
  work: (db: TenantDb) => Promise<T>,
): Promise<T> => {
  if (!database) throw new Error("Falta escolher o banco da demonstração.");
  return database.transaction(work);
};
