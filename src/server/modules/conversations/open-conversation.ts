import type { TenantDb } from "@/server/platform/db";
import { StaleLockError } from "@/server/platform/db/errors";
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
 *
 * O cliente vem antes, nas duas. Gravar a conversa mais de uma vez já o trava, e quem junta dois
 * cadastros segura os clientes enquanto espera pelas conversas: um pararia o outro.
 */
export async function lockOpenConversation(
  db: TenantDb,
  key: ConversationKey,
): Promise<Conversation> {
  const [customer] = await db.$queryRaw<unknown[]>`
    SELECT 1 FROM customers
    WHERE tenant_id = ${key.tenantId}::uuid AND id = ${key.customerId}::uuid
      AND anonymized_at IS NULL
    FOR KEY SHARE`;
  // Foi juntado a outro depois de lido: na próxima tentativa, quem chamou lê o que ficou.
  if (!customer) throw new NotFoundError("Não encontramos este cliente.");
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
  const [customer] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM customers
    WHERE tenant_id = ${tenantId}::uuid AND id = (
      SELECT customer_id FROM conversations
      WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    )
    FOR KEY SHARE`;
  await db.$executeRaw`
    SELECT 1 FROM conversations
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    FOR UPDATE`;
  const conversation = await findConversation(db, tenantId, id);
  if (conversation.customerId !== customer?.id) throw new StaleLockError();
  return conversation;
}
