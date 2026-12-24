import type { AppointmentSource } from "@/generated/prisma/enums";
import { recordAudit, SYSTEM, type Actor } from "@/server/modules/audit/record-audit";
import { publish } from "@/server/modules/outbox/events";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import { lockAgendas } from "../agenda-data";
import { describeAppointment, type AppointmentSummary } from "../appointments";
import { book } from "../book";
import { claimSlot } from "../claim-slot";
import { SlotUnavailableError } from "../errors";
import { closeEntry, lockEntry, releaseOffered } from "./entries";
import { OfferClosedError } from "./errors";

/** Quem deixa tantos avisos seguidos sem resposta não quer mais recebê-los. */
const MAX_UNANSWERED = 3;

interface Answer {
  tenantId: string;
  offerId: string;
  actor: Actor;
  /** Lança se a oferta não é de quem está respondendo. */
  authorize: (entry: { customerId: string }) => void;
}

interface Acceptance extends Answer {
  source: AppointmentSource;
  /** O preço que estava na oferta. Se já for outro, não marca. */
  expectedPriceCents?: number;
}

/**
 * Aceitar passa pelo agendamento normal: a oferta não reserva o horário. Se alguém o marcou
 * antes, a pessoa volta para a lista e recebe outras opções.
 */
export async function acceptOffer(
  { tenantId, offerId, actor, authorize, source, expectedPriceCents }: Acceptance,
  key: RequestKey,
  now = new Date(),
): Promise<AppointmentSummary> {
  const offer = await withTenant(tenantId, (db) => findOffer(db, tenantId, offerId));
  const { professionalId, startsAt, entry } = offer;
  authorize(entry);

  const { serviceId, customerId } = entry;
  const wish = { serviceId, professionalId, startsAt, bookedBy: "customer" as const };
  try {
    return await claimSlot(tenantId, wish, now, async (db) => {
      const id = await runOnce(db, { tenantId, ...key, request: { offerId } }, now, async () => {
        // A agenda antes da espera: a mesma ordem de quem distribui as ofertas.
        await lockAgendas(db, [professionalId]);
        const { pendingOffer, ...current } = await lockEntry(db, tenantId, entry.id);
        if (pendingOffer?.id !== offerId || pendingOffer.expiresAt <= now) {
          throw new OfferClosedError();
        }
        await settleOffer(db, offer, "accepted", actor);
        await closeEntry(db, { ...current, pendingOffer: null }, "booked", actor, now);
        const customer = { id: customerId };
        return book(db, { tenantId, actor, source, ...wish, customer, expectedPriceCents }, now);
      });
      return describeAppointment(db, tenantId, id);
    });
  } catch (error) {
    if (error instanceof SlotUnavailableError) {
      await withTenant(tenantId, (db) => endOffer(db, offer, "lost", SYSTEM, now));
    }
    throw error;
  }
}

/** Recusa a oferta e continua na lista, à espera de outro horário. */
export function declineOffer(
  { tenantId, offerId, actor, authorize }: Answer,
  now = new Date(),
): Promise<void> {
  return withTenant(tenantId, async (db) => {
    const offer = await findOffer(db, tenantId, offerId);
    authorize(offer.entry);
    const ended = await endOffer(db, offer, "declined", actor, now);
    if (!ended) throw new OfferClosedError();
  });
}

/** O prazo da oferta passou sem resposta. */
export async function expireOffer(
  db: TenantDb,
  tenantId: string,
  offerId: string,
  now: Date,
): Promise<void> {
  await endOffer(db, await findOffer(db, tenantId, offerId), "expired", SYSTEM, now);
}

/** A oferta como se conta a quem a recebeu, com o preço de agora. */
export const describeOffer = (tenantId: string, id: string) =>
  withTenant(tenantId, async (db) => {
    const { entry, status, ...offer } = await db.waitlistOffer.findFirstOrThrow({
      where: { tenantId, id },
      select: {
        status: true,
        startsAt: true,
        expiresAt: true,
        professional: { select: { id: true, name: true } },
        entry: { select: { service: { select: { id: true, name: true, priceCents: true } } } },
      },
    });
    return { ...offer, isOpen: status === "pending", service: entry.service };
  });

type Offer = Awaited<ReturnType<typeof findOffer>>;

async function findOffer(db: TenantDb, tenantId: string, id: string) {
  const offer = await db.waitlistOffer.findUnique({
    where: { tenantId, id },
    include: { entry: true },
  });
  if (!offer) throw new NotFoundError("Não encontramos esta oferta.");
  return offer;
}

/**
 * Encerra a oferta sem agendamento: o horário vai ao próximo da lista e a pessoa volta a
 * esperar, se ainda responde. Devolve falso se a oferta já não estava pendente.
 */
async function endOffer(
  db: TenantDb,
  offer: Offer,
  outcome: "declined" | "expired" | "lost",
  actor: Actor,
  now: Date,
): Promise<boolean> {
  const { id, tenantId, entryId } = offer;
  const { pendingOffer, ...entry } = await lockEntry(db, tenantId, entryId);
  if (pendingOffer?.id !== id) return false;

  await settleOffer(db, offer, outcome, actor);
  await releaseOffered(db, offer, now);
  if (outcome === "expired" && (await stoppedAnswering(db, tenantId, entryId))) {
    await closeEntry(db, { ...entry, pendingOffer: null }, "expired", actor, now);
    return true;
  }
  await db.waitlistEntry.update({
    where: { tenantId_id: { tenantId, id: entryId } },
    data: { status: "waiting" },
  });
  // Enquanto ela avaliava a oferta, outros horários podem ter passado sem que a olhassem.
  await publish(db, tenantId, [{ type: "waitlist.returned", payload: { entryId }, subject: id }]);
  return true;
}

/** Só conta o que chegou à pessoa: aviso que não saiu não é silêncio dela. */
async function stoppedAnswering(db: TenantDb, tenantId: string, entryId: string): Promise<boolean> {
  const latest = await db.waitlistOffer.findMany({
    where: { tenantId, entryId, notifiedAt: { not: null } },
    orderBy: { createdAt: "desc" },
    take: MAX_UNANSWERED,
    select: { status: true },
  });
  return latest.length === MAX_UNANSWERED && latest.every(({ status }) => status === "expired");
}

async function settleOffer(
  db: TenantDb,
  { id, tenantId }: Offer,
  status: "accepted" | "declined" | "expired" | "lost",
  actor: Actor,
): Promise<void> {
  await db.waitlistOffer.update({ where: { tenantId, id }, data: { status } });
  await recordAudit(db, tenantId, actor, {
    entityType: "waitlist_offer",
    entityId: id,
    action: status,
    before: { status: "pending" },
    after: { status },
  });
}
