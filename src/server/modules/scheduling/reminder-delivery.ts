import { findDestination, type Draft } from "@/server/modules/messaging/send-message";
import type { ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { isActive } from "./appointments";

/**
 * O lembrete como mensagem, ou nulo se ele perdeu o sentido: horário cancelado ou já
 * começado, regra desligada, negócio suspenso, cliente sem contato.
 */
export async function composeReminder(
  db: TenantDb,
  { tenantId, payload, now }: ReceivedEvent<{ reminderId: string }>,
): Promise<Draft | null> {
  const { status, minutesBefore, appointment } = await db.reminder.findFirstOrThrow({
    where: { tenantId, id: payload.reminderId },
    select: {
      status: true,
      minutesBefore: true,
      appointment: {
        select: {
          id: true,
          status: true,
          startsAt: true,
          service: { select: { name: true } },
          professional: { select: { name: true } },
          customer: { select: { phone: true, whatsappUserId: true } },
          tenant: { select: { name: true, timezone: true, status: true } },
        },
      },
    },
  });
  const { id: appointmentId, startsAt, service, professional, customer, tenant } = appointment;
  if (status !== "scheduled" || !isActive(appointment.status) || startsAt <= now) return null;
  if (tenant.status !== "active") return null;

  const rules = await db.reminderRule.findMany({ where: { tenantId, active: true } });
  const rule = rules.find((candidate) => candidate.minutesBefore === minutesBefore);
  if (!rule) return null;

  // Depois de uma parada, vários podem ter vencido juntos: só o mais próximo do horário sai.
  const closer = await db.reminder.findFirst({
    where: {
      tenantId,
      appointmentId,
      dueAt: { lte: now },
      minutesBefore: {
        lt: minutesBefore,
        in: rules.map((candidate) => candidate.minutesBefore),
      },
    },
    select: { id: true },
  });
  if (closer) return null;

  const destination = await findDestination(db, tenantId, customer);
  return (
    destination && {
      ...destination,
      content: {
        kind: "appointment_reminder",
        asksForConfirmation: rule.asksForConfirmation,
        businessName: tenant.name,
        timezone: tenant.timezone,
        serviceName: service.name,
        professionalName: professional.name,
        startsAt,
      },
    }
  );
}

export async function settleReminder(
  db: TenantDb,
  { tenantId, payload, now }: ReceivedEvent<{ reminderId: string }>,
  outcome: "sent" | "skipped" | "failed",
): Promise<void> {
  const sent = outcome === "sent";
  await db.reminder.updateMany({
    // O que saiu fica como enviado, mesmo que o horário tenha sido cancelado neste meio-tempo.
    where: { tenantId, id: payload.reminderId, ...(!sent && { status: "scheduled" }) },
    data: { status: outcome, ...(sent && { sentAt: now }) },
  });
}
