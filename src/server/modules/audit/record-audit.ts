import type { ActorType } from "@/generated/prisma/enums";
import type { TenantDb } from "@/server/platform/db";
import { currentRequestContext } from "@/server/platform/request-context";

/** Quem fez. Para `user`, o vínculo com o negócio; para `customer`, o cliente. */
export interface Actor {
  type: ActorType;
  id: string | null;
}

/** Sem ninguém por trás: foi o relógio, ou a consequência de outra ação. */
export const SYSTEM: Actor = { type: "system", id: null };

interface AuditedChange {
  entityType:
    | "appointment"
    | "time_block"
    | "professional"
    | "service"
    | "waitlist_entry"
    | "waitlist_offer"
    | "customer"
    | "conversation"
    /** O próprio negócio: funcionamento, políticas, IA e o que mais ele configura. */
    | "business"
    | "ready_answer"
    | "messaging_channel"
    | "membership"
    | "member_invite"
    | "outbox_event";
  entityId: string;
  action: string;
  /** Só IDs, situações e números: nome, telefone e texto livre ficam na própria tabela. */
  before?: object;
  after?: object;
}

/** Vai na mesma transação da mudança: ou ficam as duas, ou nenhuma. */
export async function recordAudit(
  db: TenantDb,
  tenantId: string,
  actor: Actor,
  change: AuditedChange,
): Promise<void> {
  await db.auditLog.create({
    data: {
      tenantId,
      actorType: actor.type,
      actorId: actor.id,
      correlationId: currentRequestContext()?.correlationId,
      ...change,
    },
  });
}
