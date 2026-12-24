import { setTimeout as sleep } from "node:timers/promises";
import type { Prisma } from "@/generated/prisma/client";
import { adminDb } from "./fixtures";

// Para montar disputas sem depender da sorte: um lado só segue quando o outro já está parado.

const GIVE_UP_MS = 4_000;

/** Espera alguém ficar parado por causa de uma trava desta transação. */
export async function untilBlocking(holder: Prisma.TransactionClient): Promise<void> {
  const [backend] = await holder.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  await until(
    () => adminDb.$queryRaw`
      SELECT 1 FROM pg_stat_activity WHERE ${backend?.pid}::int = ANY (pg_blocking_pids(pid))`,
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
