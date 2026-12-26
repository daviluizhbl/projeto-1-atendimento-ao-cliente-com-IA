import { randomUUID } from "node:crypto";
import { addDays } from "date-fns";
import type { AppointmentStatus } from "@/generated/prisma/enums";
import { recordAudit } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { postgresErrorCode } from "@/server/platform/db/errors";
import { AppError, ValidationError } from "@/server/platform/errors";
import { finishChange, type AppointmentSummary } from "./appointments";
import { lockWithAgenda } from "./attendance";
import type { AppointmentChange } from "./cancel";
import { AppointmentNotActiveError } from "./errors";
import { publishRelease } from "./release";

// Como o atendimento terminou. Quem diz é a equipe, e pode se corrigir: marcar falta para
// quem chegou atrasado não prende a pessoa nesse registro.

/** De onde cada desfecho pode sair. Cancelado e remarcado não aconteceram: não têm desfecho. */
const BEFORE_OUTCOME: AppointmentStatus[] = [
  "pending_confirmation",
  "confirmed",
  "completed",
  "no_show",
];

export class NotStartedError extends AppError {
  constructor() {
    super("not_started", 409, "Este atendimento ainda não começou.");
  }
}

/** A falta tinha liberado o horário, e ele foi ocupado. */
export class SlotRetakenError extends AppError {
  constructor(options?: ErrorOptions) {
    super(
      "slot_retaken",
      409,
      "Outro atendimento já ocupa este horário. Cancele ou remarque o outro antes de corrigir.",
      options,
    );
  }
}

const EXCLUSION_VIOLATION = "23P01";

/** O desfecho se desfaz e se refaz: cada vez que o horário volta a abrir é outra liberação. */
const occupantOf = (id: string): string => `appointment:${id}:${randomUUID()}`;

/**
 * O cliente foi atendido. Com `endedAt`, vale a hora em que terminou: se sobrou horário, ele
 * volta para a agenda. Para corrigir uma hora errada, basta concluir de novo com a certa, desde
 * que ninguém tenha ocupado o que ela tinha liberado.
 */
export function completeAppointment(
  { endedAt, ...change }: AppointmentChange & { endedAt?: Date | null },
  now = new Date(),
): Promise<AppointmentSummary> {
  return settle(change, now, async (db, appointment) => {
    const { tenantId, id, startsAt, endsAt, blockedUntil, status, professionalId } = appointment;
    if (endedAt && (endedAt <= startsAt || endedAt > now || endedAt > addDays(startsAt, 1))) {
      throw new ValidationError({
        endedAt: ["Informe uma hora entre o começo do atendimento e agora."],
      });
    }
    const newEnd = endedAt ?? endsAt;
    if (status === "completed" && newEnd.getTime() === endsAt.getTime()) return;

    // O intervalo depois do atendimento anda junto: ele é o tempo de arrumar para o próximo.
    const saved = endsAt.getTime() - newEnd.getTime();
    const freeFrom = new Date(blockedUntil.getTime() - saved);
    await db.appointment.update({
      where: { tenantId_id: { tenantId, id } },
      data: { status: "completed", endsAt: newEnd, blockedUntil: freeFrom },
      select: { id: true },
    });
    if (saved > 0) {
      const occupant = occupantOf(id);
      const released = { professionalId, from: freeFrom, until: blockedUntil, occupant };
      await publishRelease(db, tenantId, [released], now);
    }
    await recordAudit(db, tenantId, change.actor, {
      entityType: "appointment",
      entityId: id,
      action: "completed",
      before: { status, endsAt },
      after: { status: "completed", endsAt: newEnd },
    });
  });
}

/** O cliente não veio: o que resta do horário volta para a agenda. */
export function markNoShow(
  change: AppointmentChange,
  now = new Date(),
): Promise<AppointmentSummary> {
  return settle(change, now, async (db, appointment) => {
    const { tenantId, id, status, professionalId, blockedFrom, blockedUntil } = appointment;
    if (status === "no_show") return;
    await db.appointment.update({
      where: { tenantId_id: { tenantId, id } },
      data: { status: "no_show" },
      select: { id: true },
    });
    const occupant = occupantOf(id);
    const released = { professionalId, from: blockedFrom, until: blockedUntil, occupant };
    await publishRelease(db, tenantId, [released], now);
    await recordAudit(db, tenantId, change.actor, {
      entityType: "appointment",
      entityId: id,
      action: "no_show",
      before: { status },
      after: { status: "no_show" },
    });
  });
}

type LockedAppointment = Awaited<ReturnType<typeof lockWithAgenda>>;

async function settle(
  { tenantId, appointmentId, authorize, afterwards }: AppointmentChange,
  now: Date,
  write: (db: TenantDb, appointment: LockedAppointment) => Promise<void>,
): Promise<AppointmentSummary> {
  try {
    return await withTenant(tenantId, async (db) => {
      const appointment = await lockWithAgenda(db, tenantId, appointmentId);
      authorize(appointment);
      if (!BEFORE_OUTCOME.includes(appointment.status)) throw new AppointmentNotActiveError();
      if (appointment.startsAt > now) throw new NotStartedError();
      await write(db, appointment);
      return finishChange(db, tenantId, appointmentId, afterwards);
    });
  } catch (error) {
    if (postgresErrorCode(error) !== EXCLUSION_VIOLATION) throw error;
    throw new SlotRetakenError({ cause: error });
  }
}
