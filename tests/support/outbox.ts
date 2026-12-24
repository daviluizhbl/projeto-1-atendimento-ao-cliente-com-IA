import type { MessagingProvider, OutboundMessage } from "@/server/modules/messaging/provider";
import { processEvent, type Processing } from "@/server/modules/outbox/process-event";
import { handlers } from "@/worker/handlers";
import { adminDb } from "./fixtures";
import { NOW } from "./scheduling";

/** Provedor que só anota o que mandaria. */
export function recordingProvider() {
  const sent: OutboundMessage[] = [];
  const provider: MessagingProvider = {
    name: "fake",
    send: async (message) => {
      sent.push(message);
      return { externalId: `teste-${sent.length}` };
    },
  };
  return { sent, resolveProvider: () => provider };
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
    const due = await adminDb.outboxEvent.findMany({
      where: { tenantId, status: { in: ["pending", "processing"] }, availableAt: { lte: now } },
      orderBy: [{ availableAt: "asc" }, { id: "asc" }],
      select: { id: true, tenantId: true },
    });
    if (due.length === 0) return sent;
    for (const event of due) await processEvent(event, processing);
  }
}
