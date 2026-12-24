import { recordAudit, SYSTEM } from "@/server/modules/audit/record-audit";
import { leaveWaitlists } from "@/server/modules/scheduling/waitlist/entries";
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
  // Quem pediu silêncio em um cadastro continua em silêncio.
  const optedOutAt = into.optedOutAt ?? from.optedOutAt;
  if (optedOutAt) await leaveWaitlists(db, { tenantId, customerId: intoId }, SYSTEM, now);
  await moveConversations(db, tenantId, fromId, intoId);

  await db.customer.update({
    where: { tenantId_id: { tenantId, id: fromId } },
    data: { name: null, phone: null, whatsappUserId: null, anonymizedAt: now },
  });
  await db.customer.update({
    where: { tenantId_id: { tenantId, id: intoId } },
    data: { name: into.name ?? from.name, optedOutAt },
  });
  await recordAudit(db, tenantId, SYSTEM, {
    entityType: "customer",
    entityId: intoId,
    action: "merged",
    before: { mergedCustomerId: fromId },
  });
}

/**
 * Só cabe uma conversa aberta por canal. Se os dois tinham, fica a mais recente, onde está a
 * pergunta que a pessoa acabou de ler, com as mensagens das duas.
 */
async function moveConversations(
  db: TenantDb,
  tenantId: string,
  fromId: string,
  intoId: string,
): Promise<void> {
  // Antes das mensagens, como faz quem grava uma resposta.
  await db.$executeRaw`
    SELECT 1 FROM conversations
    WHERE tenant_id = ${tenantId}::uuid AND customer_id IN (${fromId}::uuid, ${intoId}::uuid)
    ORDER BY id FOR UPDATE`;
  const open = await db.conversation.findMany({
    where: { tenantId, customerId: { in: [fromId, intoId] }, status: { not: "closed" } },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    select: { id: true, channelId: true, status: true },
  });
  for (const { id, channelId, status } of open) {
    const kept = open.find((conversation) => conversation.channelId === channelId);
    if (!kept || kept.id === id) continue;
    await db.message.updateMany({
      where: { tenantId, conversationId: id },
      data: { conversationId: kept.id },
    });
    // Quem esperava por uma pessoa continua esperando.
    if (status !== "automated" && kept.status === "automated") {
      await db.conversation.update({
        where: { tenantId_id: { tenantId, id: kept.id } },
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
