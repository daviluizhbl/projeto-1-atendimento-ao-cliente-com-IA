import { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import type { AppointmentChangeKind } from "@/server/modules/messaging/provider";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { idList } from "@/server/platform/http/fields";
import { EVENTS, type EventType } from "./events";

// O que a fila desistiu de fazer, ou o provedor aceitou e não entregou, para a equipe decidir:
// tentar de novo ou deixar para lá.

const SHOWN = 50;

export const stuckEventsBody = z.strictObject({
  action: z.enum(["retry", "dismiss"], "Ação inválida."),
  ids: idList(SHOWN).refine((ids) => ids.length > 0, "Escolha ao menos um."),
});

export interface StuckEvent {
  id: string;
  type: string;
  /** Estável e sem dado pessoal, ex.: meta_131026. */
  errorCode: string | null;
  createdAt: Date;
  /** De quem se trata, se ainda der para saber. */
  customer: { id: string; name: string | null } | null;
  conversationId: string | null;
  /** O horário marcado a que se refere. */
  startsAt: Date | null;
  /** O que a equipe fez com ele, se era disso que o aviso falava. */
  change: AppointmentChangeKind | null;
}

/** Os mais antigos primeiro. `total` conta também os que não couberam na lista. */
export const listStuckEvents = (
  tenantId: string,
): Promise<{ events: StuckEvent[]; total: number }> =>
  withTenant(tenantId, async (db) => {
    // Em SQL para a situação ir escrita na consulta e o índice outbox_events_stuck servir.
    const rows = await db.$queryRaw<StuckRow[]>`
      SELECT id, type, payload, last_error AS "errorCode", created_at AS "createdAt"
      FROM outbox_events
      WHERE tenant_id = ${tenantId}::uuid AND status = 'dead' AND dismissed_at IS NULL
      ORDER BY sequence
      LIMIT ${SHOWN}`;
    const events: StuckEvent[] = [];
    for (const { payload, ...event } of rows) {
      events.push({ ...event, ...(await describe(db, tenantId, event.type, payload)) });
    }
    return { events, total: await countStuckEvents(db, tenantId) };
  });

export async function countStuckEvents(db: TenantDb, tenantId: string): Promise<number> {
  const [row] = await db.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM outbox_events
    WHERE tenant_id = ${tenantId}::uuid AND status = 'dead' AND dismissed_at IS NULL`;
  return row?.count ?? 0;
}

/**
 * Tentar de novo devolve à fila com todas as tentativas, e quem processa decide com os dados de
 * agora: lembrete de ontem não sai, nem resposta de uma conversa que já seguiu. Deixar para lá só
 * tira da lista. Diz quantos mudaram.
 */
export const handleStuckEvents = (
  tenantId: string,
  { action, ids }: z.infer<typeof stuckEventsBody>,
  actor: Actor,
  now = new Date(),
): Promise<number> =>
  withTenant(tenantId, async (db) => {
    const changed = await db.outboxEvent.updateManyAndReturn({
      where: { tenantId, id: { in: ids }, status: "dead", dismissedAt: null },
      data:
        action === "retry"
          ? { status: "pending", attempts: 0, availableAt: now }
          : { dismissedAt: now },
      select: { id: true },
    });
    for (const { id } of changed) {
      await recordAudit(db, tenantId, actor, {
        entityType: "outbox_event",
        entityId: id,
        action: action === "retry" ? "retried" : "dismissed",
      });
    }
    return changed.length;
  });

interface StuckRow {
  id: string;
  type: string;
  payload: unknown;
  errorCode: string | null;
  createdAt: Date;
}

type About = Pick<StuckEvent, "customer" | "conversationId" | "startsAt" | "change">;

const UNKNOWN: About = { customer: null, conversationId: null, startsAt: null, change: null };
const CUSTOMER = { select: { id: true, name: true, anonymizedAt: true } } as const;

/** Quem teve os dados apagados já não tem cadastro para abrir. */
const stillKnown = ({
  anonymizedAt,
  ...customer
}: {
  id: string;
  name: string | null;
  anonymizedAt: Date | null;
}): About["customer"] => (anonymizedAt ? null : customer);

const isKnown = (type: string): type is EventType => type in EVENTS;

/** O evento só tem IDs: de quem se trata se busca agora. */
async function describe(
  db: TenantDb,
  tenantId: string,
  type: string,
  payload: unknown,
): Promise<About> {
  if (!isKnown(type)) return UNKNOWN;
  const ids = EVENTS[type].safeParse(payload).data;
  if (!ids) return UNKNOWN;

  if ("appointmentId" in ids) {
    const { appointmentId, change } = ids;
    return { ...(await aboutAppointment(db, tenantId, appointmentId)), change };
  }
  if ("reminderId" in ids) {
    const reminder = await db.reminder.findFirst({ where: { tenantId, id: ids.reminderId } });
    return reminder ? aboutAppointment(db, tenantId, reminder.appointmentId) : UNKNOWN;
  }
  if ("offerId" in ids) {
    const offer = await db.waitlistOffer.findFirst({
      where: { tenantId, id: ids.offerId },
      select: { startsAt: true, entry: { select: { customer: CUSTOMER } } },
    });
    return offer
      ? { ...UNKNOWN, customer: stillKnown(offer.entry.customer), startsAt: offer.startsAt }
      : UNKNOWN;
  }
  if ("entryId" in ids) {
    const entry = await db.waitlistEntry.findFirst({
      where: { tenantId, id: ids.entryId },
      select: { customer: CUSTOMER },
    });
    return entry ? { ...UNKNOWN, customer: stillKnown(entry.customer) } : UNKNOWN;
  }
  if ("conversationId" in ids) return aboutConversation(db, tenantId, ids.conversationId);
  // Quando a entrega falha depois de aceita, o evento original tem o ID da mensagem.
  const messageId = "messageId" in ids ? ids.messageId : "eventId" in ids ? ids.eventId : null;
  const message =
    messageId &&
    (await db.message.findFirst({
      where: { tenantId, id: messageId },
      select: { conversationId: true },
    }));
  return message ? aboutConversation(db, tenantId, message.conversationId) : UNKNOWN;
}

async function aboutAppointment(db: TenantDb, tenantId: string, id: string): Promise<About> {
  const appointment = await db.appointment.findFirst({
    where: { tenantId, id },
    select: { startsAt: true, customer: CUSTOMER },
  });
  if (!appointment) return UNKNOWN;
  const { startsAt, customer } = appointment;
  return { ...UNKNOWN, startsAt, customer: stillKnown(customer) };
}

async function aboutConversation(db: TenantDb, tenantId: string, id: string): Promise<About> {
  const conversation = await db.conversation.findFirst({
    where: { tenantId, id },
    select: { customer: CUSTOMER },
  });
  return conversation
    ? { ...UNKNOWN, customer: stillKnown(conversation.customer), conversationId: id }
    : UNKNOWN;
}
