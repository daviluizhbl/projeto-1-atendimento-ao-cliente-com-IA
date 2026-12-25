import type { Principal } from "@/server/modules/auth/principal";
import { countStuckEvents } from "@/server/modules/outbox/stuck-events";
import { withTenant } from "@/server/platform/db";

/** O que espera por alguém da equipe agora. Nulo: não é assunto de quem perguntou. */
export interface Alerts {
  waitingConversations: number | null;
  stuckEvents: number | null;
}

export function readAlerts({ tenantId, permissions }: Principal): Promise<Alerts> {
  const seesInbox = permissions.has("inbox.manage");
  const seesDeliveries = permissions.has("business.manage");
  if (!seesInbox && !seesDeliveries) {
    return Promise.resolve({ waitingConversations: null, stuckEvents: null });
  }
  return withTenant(tenantId, async (db) => ({
    waitingConversations: seesInbox
      ? await db.conversation.count({ where: { tenantId, status: "waiting_human" } })
      : null,
    stuckEvents: seesDeliveries ? await countStuckEvents(db, tenantId) : null,
  }));
}
