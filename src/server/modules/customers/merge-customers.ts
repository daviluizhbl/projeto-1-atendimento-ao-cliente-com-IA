import { recordAudit, SYSTEM } from "@/server/modules/audit/record-audit";
import type { TenantDb } from "@/server/platform/db";

/**
 * Dois cadastros da mesma pessoa viram um: tudo o que era de `fromId` passa para `intoId`, e o
 * que sobra fica anônimo. Um teste confere que nenhuma tabela ligada ao cliente fica de fora.
 */
export async function mergeCustomers(
  db: TenantDb,
  tenantId: string,
  fromId: string,
  intoId: string,
  now: Date,
): Promise<void> {
  // Na ordem das travas do projeto: agendamento, cliente, espera.
  await db.$executeRaw`
    SELECT 1 FROM appointments
    WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${fromId}::uuid
    ORDER BY id FOR UPDATE`;
  await db.$executeRaw`
    SELECT 1 FROM customers
    WHERE tenant_id = ${tenantId}::uuid AND id IN (${fromId}::uuid, ${intoId}::uuid)
    ORDER BY id FOR UPDATE`;

  const from = await db.customer.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: fromId } },
    select: { name: true, optedOutAt: true },
  });
  const into = await db.customer.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: intoId } },
    select: { name: true, optedOutAt: true },
  });

  const theirs = { where: { tenantId, customerId: fromId }, data: { customerId: intoId } };
  await db.appointment.updateMany(theirs);
  await db.waitlistEntry.updateMany(theirs);
  await moveConversations(db, tenantId, fromId, intoId);

  await db.customer.update({
    where: { tenantId_id: { tenantId, id: fromId } },
    data: { name: null, phone: null, whatsappUserId: null, anonymizedAt: now },
  });
  await db.customer.update({
    where: { tenantId_id: { tenantId, id: intoId } },
    data: {
      name: into.name ?? from.name,
      // Quem pediu silêncio em um cadastro continua em silêncio.
      optedOutAt: into.optedOutAt ?? from.optedOutAt,
    },
  });
  await recordAudit(db, tenantId, SYSTEM, {
    entityType: "customer",
    entityId: intoId,
    action: "merged",
    before: { mergedCustomerId: fromId },
  });
}

/** Só cabe uma conversa aberta por canal: se os dois tinham, a de `fromId` entra na outra. */
async function moveConversations(
  db: TenantDb,
  tenantId: string,
  fromId: string,
  intoId: string,
): Promise<void> {
  const openOf = (customerId: string) =>
    db.conversation.findMany({
      where: { tenantId, customerId, status: { not: "closed" } },
      select: { id: true, channelId: true, status: true },
    });
  const kept = await openOf(intoId);
  for (const { id, channelId, status } of await openOf(fromId)) {
    const target = kept.find((conversation) => conversation.channelId === channelId);
    if (!target) continue;
    await db.message.updateMany({
      where: { tenantId, conversationId: id },
      data: { conversationId: target.id },
    });
    // Quem esperava por uma pessoa continua esperando.
    if (status !== "automated" && target.status === "automated") {
      await db.conversation.update({
        where: { tenantId_id: { tenantId, id: target.id } },
        data: { status: "waiting_human" },
      });
    }
    await db.conversation.update({
      where: { tenantId_id: { tenantId, id } },
      data: { status: "closed", state: {}, stateExpiresAt: null },
    });
  }
  await db.conversation.updateMany({
    where: { tenantId, customerId: fromId },
    data: { customerId: intoId },
  });
}
