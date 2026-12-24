import type { AppointmentStatus } from "@/generated/prisma/enums";
import { recordAudit, SYSTEM, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { lockAgendas } from "./agenda-data";
import {
  describeAppointment,
  findAppointment,
  isActive,
  lockAppointment,
  type AppointmentSummary,
} from "./appointments";
import type { AppointmentChange } from "./cancel";
import { AppointmentNotActiveError } from "./errors";

/** O cliente foi perguntado se vem: até ele responder, o horário fica a confirmar. */
export async function awaitConfirmation(
  db: TenantDb,
  tenantId: string,
  appointmentId: string,
): Promise<void> {
  const { status } = await lockWithAgenda(db, tenantId, appointmentId);
  if (status !== "confirmed") return;
  await changeStatus(db, tenantId, appointmentId, SYSTEM, status, "pending_confirmation");
}

/** O cliente respondeu que vem. Responder de novo não é erro. */
export function confirmAttendance(
  { tenantId, appointmentId, actor, authorize }: AppointmentChange,
  now = new Date(),
): Promise<AppointmentSummary> {
  return withTenant(tenantId, async (db) => {
    const appointment = await lockWithAgenda(db, tenantId, appointmentId);
    authorize(appointment);
    const { status, startsAt } = appointment;
    if (!isActive(status) || startsAt <= now) throw new AppointmentNotActiveError();
    if (status !== "confirmed") {
      await changeStatus(db, tenantId, appointmentId, actor, status, "confirmed");
    }
    return describeAppointment(db, tenantId, appointmentId);
  });
}

/** A agenda antes da linha: gravar a situação dispara a trava dela, e a ordem não pode inverter. */
async function lockWithAgenda(db: TenantDb, tenantId: string, id: string) {
  const { professionalId } = await findAppointment(db, tenantId, id);
  await lockAgendas(db, [professionalId]);
  return lockAppointment(db, tenantId, id);
}

async function changeStatus(
  db: TenantDb,
  tenantId: string,
  id: string,
  actor: Actor,
  before: AppointmentStatus,
  after: AppointmentStatus,
): Promise<void> {
  await db.appointment.update({
    where: { tenantId_id: { tenantId, id } },
    data: { status: after },
  });
  await recordAudit(db, tenantId, actor, {
    entityType: "appointment",
    entityId: id,
    action: after === "confirmed" ? "attendance_confirmed" : "attendance_requested",
    before: { status: before },
    after: { status: after },
  });
}
