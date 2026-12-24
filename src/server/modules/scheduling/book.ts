import type { AppointmentSource } from "@/generated/prisma/enums";
import type { Actor } from "@/server/modules/audit/record-audit";
import { resolveCustomer, type CustomerChoice } from "@/server/modules/customers/resolve-customer";
import type { TenantDb } from "@/server/platform/db";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import {
  createAppointment,
  finishChange,
  requireFewUpcoming,
  rulesFor,
  type Afterwards,
  type AppointmentSummary,
} from "./appointments";
import { publishChange } from "./change-notice";
import { assignHost, claimSlot, lockPlace } from "./claim-slot";
import { PriceChangedError } from "./errors";

export interface Booking {
  tenantId: string;
  actor: Actor;
  source: AppointmentSource;
  serviceId: string;
  /** Nulo: quem estiver livre. */
  professionalId: string | null;
  startsAt: Date;
  /** Quem será atendido. */
  customer: CustomerChoice;
  /** O preço que a pessoa viu antes de confirmar. Se já for outro, não marca. */
  expectedPriceCents?: number;
  afterwards?: Afterwards;
}

/** Marca um horário. Com a mesma chave, repetir o pedido devolve o mesmo agendamento. */
export function bookAppointment(
  booking: Booking,
  key: RequestKey,
  now = new Date(),
): Promise<AppointmentSummary> {
  const { tenantId, serviceId, professionalId, startsAt, customer } = booking;
  const wish = { serviceId, professionalId, startsAt, bookedBy: rulesFor(booking.actor) };
  return claimSlot(tenantId, wish, now, async (db) => {
    const request = { serviceId, professionalId, startsAt, customer };
    const id = await runOnce(db, { tenantId, ...key, request }, now, () => book(db, booking, now));
    return finishChange(db, tenantId, id, booking.afterwards);
  });
}

/** O mesmo, dentro da transação de quem chama. */
export async function book(db: TenantDb, booking: Booking, now: Date): Promise<string> {
  const { tenantId, actor, source, startsAt } = booking;
  const wish = { ...booking, bookedBy: rulesFor(actor) };

  const place = await lockPlace(db, tenantId, wish);
  const professionalId = await assignHost(db, place, wish, now);
  const customerId = await resolveCustomer(db, tenantId, booking.customer);
  if (wish.bookedBy === "customer") await requireFewUpcoming(db, tenantId, customerId, now);
  const { service } = place;
  const { expectedPriceCents = service.priceCents } = booking;
  if (service.priceCents !== expectedPriceCents) throw new PriceChangedError();
  const id = await createAppointment(
    db,
    // Quem marca pela primeira vez só passa a existir agora.
    actor.type === "customer" ? { ...actor, id: customerId } : actor,
    {
      tenantId,
      service,
      professionalId,
      customerId,
      startsAt,
      status: "confirmed",
      source,
      priceCents: service.priceCents,
    },
    now,
  );
  await publishChange(db, tenantId, actor, id, "booked");
  return id;
}
