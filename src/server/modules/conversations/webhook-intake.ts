import { readWebhook } from "@/server/modules/messaging/whatsapp/webhook";
import { withSystem } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { recordDeliveryUpdate } from "./delivery-updates";
import { receiveMessage } from "./receive";

/** Três erros em um aviso só são o banco fora do ar, não uma mensagem ruim. */
const MAX_FAILURES = 3;

/**
 * Guarda o que um aviso trouxe. Se algo não entrar, lança depois de tentar o resto: a Meta
 * repete o aviso inteiro, e o que já entrou é reconhecido e não entra de novo.
 */
export async function receiveNotification(body: Uint8Array, now = new Date()): Promise<void> {
  const { batches, unreadable } = readWebhook(parse(body));
  if (unreadable > 0) getLogger().warn({ unreadable }, "o webhook trouxe itens que não se lê");

  const failures: unknown[] = [];
  const attempt = async (store: () => Promise<void>): Promise<void> => {
    if (failures.length < MAX_FAILURES) await store().catch((error) => failures.push(error));
  };
  for (const { channelExternalId, messages, updates } of batches) {
    const channel = await findChannel(channelExternalId);
    if (!channel) {
      getLogger().warn({ channelExternalId }, "webhook de um número que não atende ninguém");
      continue;
    }
    for (const message of messages) await attempt(() => receiveMessage(channel, message, now));
    for (const update of updates) {
      await attempt(() => recordDeliveryUpdate(channel.tenantId, update));
    }
  }
  if (failures.length > 0) throw failures[0];
}

/** O negócio dono do número. Com o número desligado ou o negócio suspenso, ninguém. */
const findChannel = (externalId: string) =>
  withSystem((db) =>
    db.messagingChannel.findFirst({
      where: { externalId, active: true, tenant: { status: "active" } },
      // O número de verdade vem antes de um de teste que use o mesmo ID.
      orderBy: { provider: "asc" },
      select: { id: true, tenantId: true },
    }),
  );

/** O que não é JSON segue como nulo, que o leitor conta como ilegível. */
function parse(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
}
