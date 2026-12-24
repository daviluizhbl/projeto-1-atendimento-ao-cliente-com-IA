import { withSystem } from "@/server/platform/db";

export interface EventRef {
  id: string;
  tenantId: string;
}

/** Esperando a vez ou abandonado no meio por quem o pegou: nos dois casos o prazo decide. */
const dueAt = (instant: Date) => ({
  status: { in: ["pending" as const, "processing" as const] },
  availableAt: { lte: instant },
});

/** Os eventos de todos os negócios que já podem ser processados, do mais antigo ao mais novo. */
export const findDueEvents = (limit: number, now = new Date()): Promise<EventRef[]> =>
  withSystem((db) =>
    db.outboxEvent.findMany({
      where: dueAt(now),
      orderBy: { availableAt: "asc" },
      take: limit,
      select: { id: true, tenantId: true },
    }),
  );

/** Se há evento pronto há mais tempo que isto sem que ninguém o processe. */
export const isOutboxLate = async (toleranceMs: number, now = new Date()): Promise<boolean> => {
  const [late] = await findDueEvents(1, new Date(now.getTime() - toleranceMs));
  return late !== undefined;
};
