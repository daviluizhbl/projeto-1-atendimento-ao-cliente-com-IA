import type { TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";

export interface ConversationKey {
  tenantId: string;
  channelId: string;
  customerId: string;
}

export type Conversation = Awaited<ReturnType<typeof findConversation>>;

export async function findConversation(db: TenantDb, tenantId: string, id: string) {
  const conversation = await db.conversation.findUnique({
    where: { tenantId_id: { tenantId, id } },
  });
  if (!conversation) throw new NotFoundError("Não encontramos esta conversa.");
  return conversation;
}

/**
 * A conversa aberta do cliente neste canal, criada se não houver e travada até o fim da
 * transação. Quem grava mensagem ou publica evento de uma conversa passa por uma destas duas
 * travas: é o que mantém as respostas na ordem. Ela é a última na ordem das travas do projeto.
 */
export async function lockOpenConversation(
  db: TenantDb,
  key: ConversationKey,
): Promise<Conversation> {
  await db.conversation.createMany({ data: key, skipDuplicates: true });
  const [open] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM conversations
    WHERE tenant_id = ${key.tenantId}::uuid AND channel_id = ${key.channelId}::uuid
      AND customer_id = ${key.customerId}::uuid AND status <> 'closed'
    FOR UPDATE`;
  // Alguém da equipe a fechou neste instante: a próxima volta abre outra.
  if (!open) return lockOpenConversation(db, key);
  return findConversation(db, key.tenantId, open.id);
}

/** A conversa como está agora, sem que ninguém mais a altere até o fim da transação. */
export async function lockConversation(
  db: TenantDb,
  tenantId: string,
  id: string,
): Promise<Conversation> {
  await db.$executeRaw`
    SELECT 1 FROM conversations
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    FOR UPDATE`;
  return findConversation(db, tenantId, id);
}
