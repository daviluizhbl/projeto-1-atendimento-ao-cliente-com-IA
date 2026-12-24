import { SYSTEM } from "@/server/modules/audit/record-audit";
import { findDestination, type Draft } from "@/server/modules/messaging/send-message";
import type { DeliveryFailure, ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { infoOf } from "../appointment-info";
import { closeEntry, lockEntry, OPEN } from "./entries";

type OfferMade = ReceivedEvent<{ offerId: string }>;

/** A oferta como mensagem, ou nulo se ela já foi respondida, venceu ou não há como entregar. */
export async function composeOffer(
  db: TenantDb,
  { tenantId, payload, now }: OfferMade,
): Promise<Draft | null> {
  const { status, expiresAt, entry, ...offer } = await db.waitlistOffer.findFirstOrThrow({
    where: { tenantId, id: payload.offerId },
    select: {
      status: true,
      startsAt: true,
      expiresAt: true,
      professional: { select: { name: true } },
      entry: {
        select: {
          service: { select: { name: true, priceCents: true } },
          customer: { select: { phone: true, whatsappUserId: true, optedOutAt: true } },
        },
      },
      tenant: { select: { name: true, timezone: true, status: true } },
    },
  });
  if (status !== "pending" || expiresAt <= now || offer.tenant.status !== "active") return null;
  const { service, customer } = entry;
  if (customer.optedOutAt) return null;

  const destination = await findDestination(db, tenantId, customer);
  return (
    destination && {
      ...destination,
      content: {
        kind: "waitlist_offer",
        expiresAt,
        priceCents: service.priceCents,
        ...infoOf({ ...offer, service }),
      },
    }
  );
}

/** Quem não chegou a saber da oferta não pode ser tratado como quem a deixou passar. */
export async function recordNotice(
  db: TenantDb,
  { tenantId, payload }: OfferMade,
  sentAt: Date,
): Promise<void> {
  await db.waitlistOffer.updateMany({
    where: { tenantId, id: payload.offerId },
    data: { notifiedAt: sentAt },
  });
}

/**
 * O aviso não chegou. A oferta vence sozinha e passa adiante, mas quem não tem como receber
 * nada sai da lista: prenderia um horário atrás do outro.
 */
export async function undoNotice(
  db: TenantDb,
  { tenantId, payload: { offerId: id }, now }: OfferMade,
  { unreachable }: DeliveryFailure,
): Promise<void> {
  const { entryId } = await db.waitlistOffer.findFirstOrThrow({
    where: { tenantId, id },
    select: { entryId: true },
  });
  const entry = await lockEntry(db, tenantId, entryId);
  await db.waitlistOffer.updateMany({ where: { tenantId, id }, data: { notifiedAt: null } });
  if (unreachable && OPEN.includes(entry.status)) {
    await closeEntry(db, entry, "cancelled", SYSTEM, now);
  }
}
