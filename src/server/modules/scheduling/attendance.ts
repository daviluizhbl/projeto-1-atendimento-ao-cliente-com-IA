import type { AppointmentStatus } from "@/generated/prisma/enums";
import { recordAudit, SYSTEM, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { lockAgendas } from "./agenda-data";
import {
  findAppointment,
  finishChange,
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
  const after = "pending_confirmation";
  await changeStatus(db, tenantId, appointmentId, SYSTEM, "attendance_requested", status, after);
}

/** A pergunta não chegou a ele: não há resposta a esperar. */
export async function stopAwaiting(
  db: TenantDb,
  tenantId: string,
  appointmentId: string,
): Promise<void> {
  const { status } = await lockWithAgenda(db, tenantId, appointmentId);
  if (status !== "pending_confirmation") return;
  const action = "attendance_request_failed";
  await changeStatus(db, tenantId, appointmentId, SYSTEM, action, status, "confirmed");
}

/** O cliente respondeu que vem. Responder de novo não é erro. */
export function confirmAttendance(
  { tenantId, appointmentId, actor, authorize, afterwards }: AppointmentChange,
  now = new Date(),
): Promise<AppointmentSummary> {
  return withTenant(tenantId, async (db) => {
    const appointment = await lockWithAgenda(db, tenantId, appointmentId);
    authorize(appointment);
    const { status, startsAt } = appointment;
    if (!isActive(status) || startsAt <= now) throw new AppointmentNotActiveError();
    if (status !== "confirmed") {
      const action = "attendance_confirmed";
      await changeStatus(db, tenantId, appointmentId, actor, action, status, "confirmed");
    }
    return finishChange(db, tenantId, appointmentId, afterwards);
  });
}

/** A agenda antes da linha: gravar a situação dispara a trava dela, e a ordem não pode inverter. */
export async function lockWithAgenda(db: TenantDb, tenantId: string, id: string) {
  const { professionalId } = await findAppointment(db, tenantId, id);
  await lockAgendas(db, [professionalId]);
  return lockAppointment(db, tenantId, id);
}

async function changeStatus(
  db: TenantDb,
  tenantId: string,
  id: string,
  actor: Actor,
  action: string,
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
    action,
    before: { status: before },
    after: { status: after },
  });
}
