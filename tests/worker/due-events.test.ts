import { expect, it, vi } from "vitest";
import { findDueEvents } from "@/server/modules/outbox/due-events";
import { adminDb, createBusiness } from "../support/fixtures";

// Aqui, e não com os outros testes do outbox, porque a contagem do Postgres é da tabela toda.

/** Quantas leituras o outbox já teve, e quantas linhas elas percorreram sem usar índice. */
async function readsSoFar(): Promise<{ scans: number; rowsWithoutIndex: number }> {
  const [stats] = await adminDb.$queryRaw<{ scans: number; rowsWithoutIndex: number }[]>`
    SELECT (seq_scan + idx_scan)::int AS "scans", seq_tup_read::int AS "rowsWithoutIndex"
    FROM pg_stat_user_tables WHERE relname = 'outbox_events'`;
  if (!stats) throw new Error("O Postgres não contou as leituras do outbox.");
  return stats;
}

it("a varredura não percorre o que já foi processado", async () => {
  const history = 5_000;
  const { tenantId } = await createBusiness();
  await adminDb.$executeRaw`
    INSERT INTO outbox_events (id, tenant_id, type, payload, dedupe_key, status, available_at)
    SELECT gen_random_uuid(), ${tenantId}::uuid, 'teste', '{}', 'antigo:' || n, 'done', now()
    FROM generate_series(1, ${history}::int) AS n`;
  await adminDb.$executeRaw`ANALYZE outbox_events`;

  const before = await readsSoFar();
  // Repete porque o Postgres publica a contagem de uma conexão no máximo uma vez por segundo.
  const after = await vi.waitFor(
    async () => {
      await findDueEvents(100);
      const reads = await readsSoFar();
      expect(reads.scans).toBeGreaterThan(before.scans);
      return reads;
    },
    { timeout: 10_000, interval: 200 },
  );
  expect(after.rowsWithoutIndex - before.rowsWithoutIndex).toBeLessThan(history);
});
