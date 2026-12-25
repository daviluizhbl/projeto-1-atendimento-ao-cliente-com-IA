import type { Actor } from "@/server/modules/audit/record-audit";
import type { AppointmentChangeKind } from "@/server/modules/messaging/provider";
import { findDestination, type Draft } from "@/server/modules/messaging/send-message";
import { publish } from "@/server/modules/outbox/events";
import type { ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { APPOINTMENT_INFO, infoOf } from "./appointment-info";
import { ACTIVE, isActive } from "./appointments";

/** Só o que a equipe faz vira aviso: quem mexeu no próprio horário já sabe. */
export async function publishChange(
  db: TenantDb,
  tenantId: string,
  actor: Actor,
  appointmentId: string,
  change: AppointmentChangeKind,
): Promise<void> {
  if (actor.type !== "user") return;
  await publish(db, tenantId, [
    {
      type: "appointment.changed",
      payload: { appointmentId, change },
      subject: `${appointmentId}:${change}`,
    },
  ]);
}

/** Cancelado por engano e marcado de novo: quem lesse só do cancelamento não viria. */
const isBookedAgain = async (
  db: TenantDb,
  slot: { tenantId: string; customerId: string; startsAt: Date },
  cancelledAt: Date,
): Promise<boolean> => {
  // O que ela já tinha nessa hora, com outro profissional, não está no lugar do cancelado.
  const where = { ...slot, status: { in: ACTIVE }, createdAt: { gt: cancelledAt } };
  return (await db.appointment.count({ where })) > 0;
};

/** O aviso como mensagem, ou nulo se o horário já passou ou mudou de novo. */
export async function composeChangeNotice(
  db: TenantDb,
  {
    tenantId,
    payload,
    createdAt,
    now,
  }: ReceivedEvent<{ appointmentId: string; change: AppointmentChangeKind }>,
): Promise<Draft | null> {
  const { appointmentId: id, change } = payload;
  const { status, customer, customerId, ...appointment } = await db.appointment.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: { ...APPOINTMENT_INFO, customerId: true },
  });
  const isStillTrue = change === "cancelled" ? status === "cancelled" : isActive(status);
  const { startsAt } = appointment;
  if (!isStillTrue || startsAt <= now) return null;
  const slot = { tenantId, customerId, startsAt };
  if (change === "cancelled" && (await isBookedAgain(db, slot, createdAt))) return null;
  if (appointment.tenant.status !== "active") return null;
  // Quem pediu silêncio ainda precisa saber que o horário que ele tinha mudou.
  if (change === "booked" && customer.optedOutAt) return null;

  const destination = await findDestination(db, tenantId, customer);
  return (
    destination && {
      ...destination,
      content: { kind: "appointment_notice", change, ...infoOf(appointment) },
    }
  );
}
