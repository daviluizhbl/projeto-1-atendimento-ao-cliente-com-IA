import type { AppointmentSource } from "@/generated/prisma/enums";
import { recordAudit } from "@/server/modules/audit/record-audit";
import { resolveCustomer } from "@/server/modules/customers/resolve-customer";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import {
  createAppointment,
  findAppointment,
  finishChange,
  lockAppointment,
  requireChangeable,
  rulesFor,
  type AppointmentSummary,
} from "./appointments";
import type { AppointmentChange } from "./cancel";
import { publishChange } from "./change-notice";
import { assignHost, claimSlot, lockPlace } from "./claim-slot";
import { SameSlotError } from "./errors";
import { publishRelease } from "./release";
import { skipReminders } from "./reminders";
import type { SlotWish } from "./search-openings";

export interface Rescheduling extends AppointmentChange {
  source: AppointmentSource;
  startsAt: Date;
  /** Sem valor, continua com quem já ia atender. Nulo: quem estiver livre. */
  professionalId?: string | null;
}

/**
 * Troca o horário: o agendamento antigo vira `rescheduled` e nasce outro que aponta para ele,
 * na mesma transação. Se o novo horário não puder ser marcado, o antigo continua valendo.
 */
export async function rescheduleAppointment(
  change: Rescheduling,
  key: RequestKey,
  now = new Date(),
): Promise<AppointmentSummary> {
  const { tenantId, appointmentId, actor, startsAt } = change;
  // Serviço e profissional de um agendamento nunca mudam: podem ser lidos antes da trava. O dono
  // pode, se dois cadastros viram um, e por isso é conferido de novo depois dela.
  const { serviceId, ...current } = await withTenant(tenantId, (db) =>
    findAppointment(db, tenantId, appointmentId),
  );
  change.authorize(current);

  const { professionalId = current.professionalId } = change;
  const bookedBy = rulesFor(actor);
  const wish = { serviceId, professionalId, startsAt, bookedBy, alreadyBooked: true };
  return claimSlot(tenantId, wish, now, async (db) => {
    const request = { appointmentId, professionalId, startsAt };
    const id = await runOnce(db, { tenantId, ...key, request }, now, () =>
      move(db, change, wish, current.professionalId, now),
    );
    return finishChange(db, tenantId, id, change.afterwards);
  });
}

async function move(
  db: TenantDb,
  { tenantId, appointmentId, actor, authorize, source, startsAt }: Rescheduling,
  wish: SlotWish,
  currentProfessionalId: string,
  now: Date,
): Promise<string> {
  const place = await lockPlace(db, tenantId, wish, [currentProfessionalId]);
  const old = await lockAppointment(db, tenantId, appointmentId);
  authorize(old);
  requireChangeable(old, actor, place.business.rescheduleMinNoticeMinutes, now);
  // O que passou sem ninguém concluir pode ser de quem teve os dados apagados: sem nome nem
  // telefone, a equipe não saberia por quem esperar no horário novo.
  await resolveCustomer(db, tenantId, { id: old.customerId });

  // Antes de procurar lugar: o horário antigo não pode atrapalhar o novo.
  await db.appointment.update({
    where: { tenantId_id: { tenantId, id: appointmentId } },
    data: { status: "rescheduled" },
  });
  await skipReminders(db, tenantId, appointmentId);

  const professionalId = await assignHost(db, place, wish, now);
  const staysPut = startsAt.getTime() === old.startsAt.getTime();
  if (staysPut && professionalId === old.professionalId) throw new SameSlotError();

  const id = await createAppointment(
    db,
    actor,
    {
      tenantId,
      service: place.service,
      professionalId,
      customerId: old.customerId,
      startsAt,
      // Quem escolheu o novo horário foi o cliente: não falta ele confirmar.
      status: actor.type === "user" ? old.status : "confirmed",
      source,
      priceCents: old.priceCents,
      rescheduledFromId: appointmentId,
    },
    now,
  );
  const occupant = `appointment:${appointmentId}`;
  const { blockedFrom: from, blockedUntil: until } = old;
  const released = { professionalId: old.professionalId, from, until, occupant };
  await publishRelease(db, tenantId, [released], now);
  await publishChange(db, tenantId, actor, id, "rescheduled");
  await recordAudit(db, tenantId, actor, {
    entityType: "appointment",
    entityId: appointmentId,
    action: "rescheduled",
    before: { status: old.status },
    after: { status: "rescheduled", rescheduledToId: id },
  });
  return id;
}
