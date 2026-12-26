import type { MessagingProviderKind } from "@/generated/prisma/enums";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";

/** Um número por onde o negócio conversa. Quem o registra é a plataforma. */
export interface Channel {
  id: string;
  provider: MessagingProviderKind;
  displayPhone: string | null;
  active: boolean;
}

const FIELDS = { id: true, provider: true, displayPhone: true, active: true } as const;

export const listChannels = (tenantId: string): Promise<Channel[]> =>
  withTenant(tenantId, (db) => readChannels(db, tenantId));

const readChannels = (db: TenantDb, tenantId: string): Promise<Channel[]> =>
  db.messagingChannel.findMany({
    where: { tenantId },
    orderBy: [{ active: "desc" }, { createdAt: "asc" }],
    select: FIELDS,
  });

/**
 * Liga ou desliga um número. Lembretes e avisos saem por um só: ligar um desliga os outros.
 * Desligado, nada chega nem sai por ele. O painel continua; a página pública mostra os horários,
 * mas não marca, porque o código que confirma o telefone não tem por onde sair.
 */
export const setChannelActive = (
  tenantId: string,
  id: string,
  active: boolean,
  actor: Actor,
): Promise<Channel[]> =>
  withTenant(tenantId, async (db) => {
    // Todos, na mesma ordem: dois ligados ao mesmo tempo deixariam os dois ativos.
    await db.$executeRaw`
      SELECT 1 FROM messaging_channels WHERE tenant_id = ${tenantId}::uuid ORDER BY id FOR UPDATE`;
    const channel = await db.messagingChannel.findFirst({
      where: { tenantId, id },
      select: FIELDS,
    });
    if (!channel) throw new NotFoundError("Não encontramos este número.");
    if (channel.active !== active) {
      if (active) {
        await db.messagingChannel.updateMany({
          where: { tenantId, active: true },
          data: { active: false },
        });
      }
      await db.messagingChannel.updateMany({ where: { tenantId, id }, data: { active } });
      await recordAudit(db, tenantId, actor, {
        entityType: "messaging_channel",
        entityId: id,
        action: active ? "activated" : "deactivated",
      });
    }
    return readChannels(db, tenantId);
  });
