import { withSystem } from "@/server/platform/db";

export interface EventRef {
  id: string;
  tenantId: string;
}

/**
 * Os eventos de todos os negócios que já podem ser processados, do mais antigo ao mais novo:
 * os que esperam a vez e os que alguém pegou e largou no meio, quando o prazo dele vence. Dos
 * que têm a mesma `ordering_key`, só o primeiro que ainda não terminou.
 *
 * Em SQL para as situações irem escritas na consulta. O Prisma as manda como parâmetro, e aí
 * o Postgres não usa o índice outbox_events_ready, que só cobre estas duas: cada varredura
 * leria a tabela inteira.
 */
export const findDueEvents = (limit: number, now = new Date()): Promise<EventRef[]> =>
  withSystem(
    (db) => db.$queryRaw<EventRef[]>`
      SELECT id, tenant_id AS "tenantId" FROM outbox_events AS event
      WHERE status IN ('pending', 'processing') AND available_at <= ${now}::timestamptz
        AND NOT EXISTS (
          SELECT 1 FROM outbox_events AS earlier
          WHERE earlier.status IN ('pending', 'processing')
            AND earlier.tenant_id = event.tenant_id
            AND earlier.ordering_key = event.ordering_key
            AND earlier.sequence < event.sequence)
      ORDER BY available_at
      LIMIT ${limit}`,
  );

/** Se há evento pronto há mais tempo que isto sem que ninguém o processe. */
export const isOutboxLate = async (toleranceMs: number, now = new Date()): Promise<boolean> => {
  const [late] = await findDueEvents(1, new Date(now.getTime() - toleranceMs));
  return late !== undefined;
};
