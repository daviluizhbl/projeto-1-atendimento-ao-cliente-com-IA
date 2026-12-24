import { max, min } from "date-fns";
import { identifyContact } from "@/server/modules/customers/identify-contact";
import type { InboundMessage } from "@/server/modules/messaging/provider";
import { publish } from "@/server/modules/outbox/events";
import { withTenant } from "@/server/platform/db";
import { lockOpenConversation } from "./open-conversation";

/**
 * Guarda uma mensagem de cliente e pede a resposta, na mesma transação: ou ficam as duas
 * coisas, ou nenhuma. O provedor repete avisos, e o mesmo ID nunca entra duas vezes.
 */
export async function receiveMessage(
  { id: channelId, tenantId }: { id: string; tenantId: string },
  { externalId, from, profileName, sentAt, text }: InboundMessage,
  now = new Date(),
): Promise<void> {
  await withTenant(tenantId, async (db) => {
    const known = await db.message.count({ where: { tenantId, externalId } });
    if (known > 0) return;

    const customerId = await identifyContact(db, tenantId, from, profileName, now);
    const conversation = await lockOpenConversation(db, { tenantId, channelId, customerId });
    // Um relógio adiantado do provedor não pode pôr a mensagem no futuro.
    const createdAt = min([sentAt, now]);
    const [stored] = await db.message.createManyAndReturn({
      data: {
        tenantId,
        conversationId: conversation.id,
        direction: "inbound",
        status: "received",
        authorType: "customer",
        body: text,
        externalId,
        createdAt,
      },
      // A mesma mensagem, recebida duas vezes ao mesmo tempo.
      skipDuplicates: true,
      select: { id: true },
    });
    if (!stored) return;

    await db.conversation.update({
      where: { tenantId_id: { tenantId, id: conversation.id } },
      data: { lastMessageAt: max([conversation.lastMessageAt, createdAt]) },
    });
    await publish(db, tenantId, [
      {
        type: "conversation.received",
        payload: { conversationId: conversation.id },
        subject: stored.id,
        orderingKey: `in:${conversation.id}`,
      },
    ]);
  });
}
