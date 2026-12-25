import { z } from "zod";
import type { MessageStatus } from "@/generated/prisma/enums";
import type { DeliveryUpdate } from "@/server/modules/messaging/provider";
import { publish } from "@/server/modules/outbox/events";
import { withTenant, type TenantDb } from "@/server/platform/db";

/** Os avisos chegam fora de ordem: cada um só vale sobre estas situações. */
const COMES_AFTER: Record<"sent" | "delivered" | "read", MessageStatus[]> = {
  sent: ["queued"],
  delivered: ["queued", "sent"],
  read: ["queued", "sent", "delivered"],
};

const FAILED = "delivery.failed";

/** Quando a mensagem falhou pela última vez, pelo que o provedor já contou. */
async function lastFailureOf(db: TenantDb, tenantId: string, eventId: string): Promise<Date> {
  const prefix = `${FAILED}:${eventId}:`;
  const failures = await db.outboxEvent.findMany({
    where: { tenantId, type: FAILED, dedupeKey: { startsWith: prefix } },
    select: { dedupeKey: true },
  });
  const times = failures.map(({ dedupeKey }) => Number(dedupeKey.slice(prefix.length)));
  return new Date(Math.max(0, ...times));
}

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
      select: { status: true, sentAt: true },
    });
    if (!event) return;
    // Atrasado ou repetido, o aviso de um envio que já falhou não conta nada do reenvio.
    if (!event.sentAt && at <= (await lastFailureOf(db, tenantId, id))) return;
    // Saiu, mesmo que o worker tenha morrido antes de anotar: não pode sair de novo. A não ser
    // que a fila já tenha desistido e ela falhou mesmo: aí, tentar de novo precisa mandá-la.
    const isKnownFailure = status === "failed" && event.status === "dead";
    if (!event.sentAt && !isKnownFailure) {
      await db.outboxEvent.updateMany({
        where: { tenantId, id, sentAt: null },
        data: { sentAt: at },
      });
    }
    if (status === "failed") {
      const failure = { eventId: id, code: code ?? "unknown", unreachable };
      // A Meta repete o aviso com a mesma hora. Com outra, é a falha de um novo envio.
      const subject = `${id}:${at.getTime()}`;
      await publish(db, tenantId, [{ type: FAILED, payload: failure, subject }]);
      return;
    }
    await db.message.updateMany({
      where: { tenantId, id, status: { in: COMES_AFTER[status] } },
      data: { status },
    });
  });
}
