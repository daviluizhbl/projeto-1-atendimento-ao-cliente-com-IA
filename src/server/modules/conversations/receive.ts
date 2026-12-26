import { max, min, subDays } from "date-fns";
import { identifyContact } from "@/server/modules/customers/identify-contact";
import type { InboundMessage } from "@/server/modules/messaging/provider";
import { publish } from "@/server/modules/outbox/events";
import { erasedIdOf } from "@/server/modules/privacy/erased-id";
import { MIN_MESSAGE_DAYS } from "@/server/modules/privacy/periods";
import { withTenant } from "@/server/platform/db";
import { isDeadlock, isDuplicate } from "@/server/platform/db/errors";
import { lockOpenConversation } from "./open-conversation";

interface Channel {
  id: string;
  tenantId: string;
}

/** Guarda uma mensagem de cliente. O provedor repete avisos: o mesmo ID nunca entra duas vezes. */
export async function receiveMessage(
  channel: Channel,
  message: InboundMessage,
  now = new Date(),
): Promise<void> {
  try {
    await store(channel, message, now);
  } catch (error) {
    // A mesma pessoa em dois avisos ao mesmo tempo, um com o telefone e outro só com o ID. Quem
    // perde a disputa tenta de novo: agora vê o outro cadastro, e junta os dois. O mesmo vale para
    // quem o banco desfez em um impasse. Sem isto, a mensagem esperaria a Meta repetir o aviso.
    if (!isDuplicate(error) && !isDeadlock(error)) throw error;
    await store(channel, message, now);
  }
}

/** A mensagem e o pedido de resposta, na mesma transação: ou ficam as duas coisas, ou nenhuma. */
async function store(
  { id: channelId, tenantId }: Channel,
  { externalId, from, profileName, sentAt, quotedId, text }: InboundMessage,
  now: Date,
): Promise<void> {
  // Tão antiga, só pode ser repetida, e o ID que a reconheceria já pode ter sido apagado.
  if (sentAt < subDays(now, MIN_MESSAGE_DAYS)) return;
  await withTenant(tenantId, async (db) => {
    const known = await db.message.count({
      where: { tenantId, externalId: { in: [externalId, erasedIdOf(externalId)] } },
    });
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
        quotedId,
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
