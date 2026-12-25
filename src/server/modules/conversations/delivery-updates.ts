import { z } from "zod";
import type { MessageStatus } from "@/generated/prisma/enums";
import type { DeliveryUpdate } from "@/server/modules/messaging/provider";
import { publish } from "@/server/modules/outbox/events";
import { withTenant } from "@/server/platform/db";

/** Os avisos chegam fora de ordem: cada um só vale sobre estas situações. */
const COMES_AFTER: Record<"sent" | "delivered" | "read", MessageStatus[]> = {
  sent: ["queued"],
  delivered: ["queued", "sent"],
  read: ["queued", "sent", "delivered"],
};

/**
 * O provedor contou o que houve com uma mensagem nossa. A chave que mandamos com ela é o ID do
 * evento do outbox e também o da linha em `messages`.
 */
export async function recordDeliveryUpdate(
  tenantId: string,
  { idempotencyKey, status, at, code, unreachable }: DeliveryUpdate,
): Promise<void> {
  // O código por telefone usa outra chave: não tem evento nem histórico.
  const { success, data: id } = z.uuid().safeParse(idempotencyKey);
  if (!success) return;

  await withTenant(tenantId, async (db) => {
    const event = await db.outboxEvent.findFirst({
      where: { tenantId, id },
      select: { sentAt: true },
    });
    if (!event) return;
    // Saiu, mesmo que o worker tenha morrido antes de anotar: não pode sair de novo.
    if (!event.sentAt) {
      await db.outboxEvent.updateMany({
        where: { tenantId, id, sentAt: null },
        data: { sentAt: at },
      });
    }
    if (status === "failed") {
      const failure = { eventId: id, code: code ?? "unknown", unreachable };
      await publish(db, tenantId, [{ type: "delivery.failed", payload: failure, subject: id }]);
      return;
    }
    await db.message.updateMany({
      where: { tenantId, id, status: { in: COMES_AFTER[status] } },
      data: { status },
    });
  });
}
