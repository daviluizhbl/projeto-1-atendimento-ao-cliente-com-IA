import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant } from "@/server/platform/db";
import {
  finishChange,
  lockAppointment,
  requireChangeable,
  type Afterwards,
  type AppointmentSummary,
} from "./appointments";
import { loadBusiness } from "./business";
import { publishChange } from "./change-notice";
import { publishRelease } from "./release";
import { skipReminders } from "./reminders";

export interface AppointmentChange {
  tenantId: string;
  appointmentId: string;
  actor: Actor;
  /** Lança se quem pede não pode mexer neste agendamento. */
  authorize: (appointment: { customerId: string; professionalId: string }) => void;
  afterwards?: Afterwards;
}

export function cancelAppointment(
  { tenantId, appointmentId, actor, authorize, afterwards }: AppointmentChange,
  now = new Date(),
): Promise<AppointmentSummary> {
  return withTenant(tenantId, async (db) => {
    const appointment = await lockAppointment(db, tenantId, appointmentId);
    authorize(appointment);

    // Pedir de novo não é erro: o horário já está cancelado, como a pessoa queria.
    if (appointment.status !== "cancelled") {
      const { cancelMinNoticeMinutes } = await loadBusiness(db, tenantId);
      requireChangeable(appointment, actor, cancelMinNoticeMinutes, now);

      const { professionalId, blockedFrom, blockedUntil, status } = appointment;
      await db.appointment.update({
        where: { tenantId_id: { tenantId, id: appointmentId } },
        data: { status: "cancelled" },
      });
      await skipReminders(db, tenantId, appointmentId);
      const occupant = `appointment:${appointmentId}`;
      const released = { professionalId, from: blockedFrom, until: blockedUntil, occupant };
      await publishRelease(db, tenantId, [released], now);
      await publishChange(db, tenantId, actor, appointmentId, "cancelled");
      await recordAudit(db, tenantId, actor, {
        entityType: "appointment",
        entityId: appointmentId,
        action: "cancelled",
        before: { status },
        after: { status: "cancelled" },
      });
    }
    return finishChange(db, tenantId, appointmentId, afterwards);
  });
}
