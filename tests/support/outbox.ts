import type { MessagingProvider, OutboundMessage } from "@/server/modules/messaging/provider";
import { processEvent, type Processing } from "@/server/modules/outbox/process-event";
import { createHandlers } from "@/worker/handlers";
import { adminDb } from "./fixtures";
import { NOW } from "./scheduling";

/** Quem cuida dos eventos com a IA desligada. */
export const handlers = createHandlers(null);

/** Provedor que só anota o que mandaria. */
export function recordingProvider() {
  const sent: OutboundMessage[] = [];
  const provider: MessagingProvider = {
    name: "fake",
    send: async (message) => {
      sent.push(message);
      return { externalId: `teste-${message.idempotencyKey}` };
    },
  };
  return { sent, resolveProvider: () => provider };
}

/** O mesmo critério de `findDueEvents`, mas para um negócio só. */
async function dueEvents(tenantId: string, now: Date) {
  // "Assim que puder" é gravado com o relógio de verdade, que um dia passa o destes testes.
  await adminDb.$executeRaw`
    UPDATE outbox_events SET available_at = ${now}::timestamptz
    WHERE tenant_id = ${tenantId}::uuid AND available_at = created_at
      AND available_at > ${now}::timestamptz`;
  const unfinished = await adminDb.outboxEvent.findMany({
    where: { tenantId, status: { in: ["pending", "processing"] } },
    orderBy: { sequence: "asc" },
    select: { id: true, tenantId: true, orderingKey: true, availableAt: true },
  });
  const isFirstOfItsKey = ({ id, orderingKey }: (typeof unfinished)[number]) =>
    orderingKey === null ||
    unfinished.find((other) => other.orderingKey === orderingKey)?.id === id;
  return unfinished
    .filter((event) => event.availableAt <= now && isFirstOfItsKey(event))
    .sort((a, b) => a.availableAt.getTime() - b.availableAt.getTime());
}

/**
 * Faz o papel do worker para um negócio: processa tudo o que já pode ser processado neste
 * instante, inclusive o que um evento gerar para outro. Devolve as mensagens enviadas.
 */
export async function processEvents(
  tenantId: string,
  now = NOW,
  overrides: Partial<Processing> = {},
): Promise<OutboundMessage[]> {
  const { sent, resolveProvider } = recordingProvider();
  const processing = { handlers, resolveProvider, clock: () => now, ...overrides };
  for (;;) {
    const due = await dueEvents(tenantId, now);
    if (due.length === 0) return sent;
    for (const event of due) await processEvent(event, processing);
  }
}
