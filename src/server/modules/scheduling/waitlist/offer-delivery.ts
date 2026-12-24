import { findDestination, type Draft } from "@/server/modules/messaging/send-message";
import type { ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";

/** A oferta como mensagem, ou nulo se ela já foi respondida, venceu ou não há como entregar. */
export async function composeOffer(
  db: TenantDb,
  { tenantId, payload, now }: ReceivedEvent<{ offerId: string }>,
): Promise<Draft | null> {
  const { status, startsAt, expiresAt, professional, entry, tenant } =
    await db.waitlistOffer.findFirstOrThrow({
      where: { tenantId, id: payload.offerId },
      select: {
        status: true,
        startsAt: true,
        expiresAt: true,
        professional: { select: { name: true } },
        entry: {
          select: {
            service: { select: { name: true } },
            customer: { select: { phone: true, whatsappUserId: true } },
          },
        },
        tenant: { select: { name: true, timezone: true, status: true } },
      },
    });
  if (status !== "pending" || expiresAt <= now || tenant.status !== "active") return null;

  const destination = await findDestination(db, tenantId, entry.customer);
  return (
    destination && {
      ...destination,
      content: {
        kind: "waitlist_offer",
        expiresAt,
        businessName: tenant.name,
        timezone: tenant.timezone,
        serviceName: entry.service.name,
        professionalName: professional.name,
        startsAt,
      },
    }
  );
}
