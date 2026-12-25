import { setTimeout as sleep } from "node:timers/promises";
import type { Prisma } from "@/generated/prisma/client";
import { adminDb } from "./fixtures";

// Para montar disputas sem depender da sorte: um lado só segue quando o outro já está parado.

const GIVE_UP_MS = 4_000;

/**
 * Espera alguém ficar parado por causa desta transação, ou atrás de quem já está. Com `command`,
 * só conta quem parou nele: é para quando a trava alcança também outros testes.
 */
export async function untilBlocking(
  holder: Prisma.TransactionClient,
  count = 1,
  command = "%",
): Promise<void> {
  const [backend] = await holder.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  await until(
    () => adminDb.$queryRaw`
      WITH RECURSIVE blocked(pid) AS (
        SELECT ${backend?.pid}::int
        UNION
        SELECT waiting.pid FROM pg_stat_activity waiting
        JOIN blocked ON blocked.pid = ANY (pg_blocking_pids(waiting.pid))
      )
      SELECT 1 FROM blocked JOIN pg_stat_activity USING (pid)
      WHERE pid <> ${backend?.pid}::int AND query LIKE ${command}
      HAVING count(*) >= ${count}::int`,
  );
}

/** Espera alguém entrar na fila desta agenda, seja quem for que a esteja segurando. */
export const untilQueuedFor = (professionalId: string): Promise<void> =>
  until(
    () => adminDb.$queryRaw`
      SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted
        AND (classid::bigint << 32) + objid::bigint = hashtextextended(${professionalId}, 0)`,
  );

async function until(findWaiting: () => Promise<unknown>): Promise<void> {
  const giveUpAt = Date.now() + GIVE_UP_MS;
  while (((await findWaiting()) as unknown[]).length === 0) {
    if (Date.now() > giveUpAt) throw new Error("Ninguém ficou esperando a trava.");
    await sleep(20);
  }
}
