import { isUnderAttack } from "@/server/modules/auth/login-throttle";
import type { Principal } from "@/server/modules/auth/principal";
import { countUnanswered } from "@/server/modules/conversations/inbox";
import { readDailyUsage, type Exhausted } from "@/server/modules/messaging/daily-limit";
import { countStuckEvents } from "@/server/modules/outbox/stuck-events";
import { withTenant } from "@/server/platform/db";

/** O que espera por alguém da equipe agora. Nulo: não é assunto de quem perguntou. */
export interface Alerts {
  /** O robô chamou, e ninguém assumiu ainda. */
  waitingConversations: number | null;
  /** Alguém assumiu, e o cliente escreveu depois disso. */
  unansweredConversations: number | null;
  stuckEvents: number | null;
  /** O que o teto de mensagens pagas já segura hoje. Nulo também se ainda não segura nada. */
  exhaustedMessages: Exhausted | null;
  /** A senha de quem perguntou vem sendo errada a partir de muitos endereços. */
  isUnderAttack: boolean;
}

const NOTHING_FROM_TEAM = {
  waitingConversations: null,
  unansweredConversations: null,
  stuckEvents: null,
  exhaustedMessages: null,
};

export async function readAlerts(principal: Principal, now = new Date()): Promise<Alerts> {
  const [ofTeam, isAttacked] = await Promise.all([
    readTeamAlerts(principal, now),
    isUnderAttack(principal.user.email),
  ]);
  return { ...ofTeam, isUnderAttack: isAttacked };
}

function readTeamAlerts(
  { tenantId, membershipId, permissions }: Principal,
  now: Date,
): Promise<Omit<Alerts, "isUnderAttack">> {
  const seesInbox = permissions.has("inbox.manage");
  const seesDeliveries = permissions.has("business.manage");
  if (!seesInbox && !seesDeliveries) return Promise.resolve(NOTHING_FROM_TEAM);
  return withTenant(tenantId, async (db) => ({
    waitingConversations: seesInbox
      ? await db.conversation.count({ where: { tenantId, status: "waiting_human" } })
      : null,
    unansweredConversations: seesInbox
      ? await countUnanswered(db, tenantId, membershipId, now)
      : null,
    stuckEvents: seesDeliveries ? await countStuckEvents(db, tenantId) : null,
    exhaustedMessages: seesDeliveries ? (await readDailyUsage(db, tenantId, now)).exhausted : null,
  }));
}
