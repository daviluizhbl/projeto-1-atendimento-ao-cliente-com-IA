import { findDestination, type Draft } from "@/server/modules/messaging/send-message";
import type { Delivery, ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { APPOINTMENT_INFO, infoOf } from "./appointment-info";
import { isActive } from "./appointments";
import { awaitConfirmation } from "./attendance";

type DueReminder = ReceivedEvent<{ reminderId: string }>;

/**
 * O lembrete como mensagem, ou nulo se ele perdeu o sentido: horário cancelado ou já
 * começado, regra desligada, negócio suspenso, cliente sem contato ou que pediu silêncio.
 */
export async function composeReminder(
  db: TenantDb,
  { tenantId, payload, now }: DueReminder,
): Promise<Draft | null> {
  const { status, minutesBefore, appointment } = await db.reminder.findFirstOrThrow({
    where: { tenantId, id: payload.reminderId },
    select: {
      status: true,
      minutesBefore: true,
      appointment: { select: APPOINTMENT_INFO },
    },
  });
  const { id: appointmentId, startsAt, customer, tenant } = appointment;
  // `failed` volta a sair se alguém reenviar o evento abandonado.
  const isPending = status === "scheduled" || status === "failed";
  if (!isPending || !isActive(appointment.status) || startsAt <= now) return null;
  if (tenant.status !== "active" || customer.optedOutAt) return null;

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
        ...infoOf(appointment),
      },
    }
  );
}

export async function settleReminder(
  db: TenantDb,
  { tenantId, payload: { reminderId: id } }: DueReminder,
  delivery: Delivery | null,
): Promise<void> {
  if (!delivery) {
    await db.reminder.updateMany({
      where: { tenantId, id, status: "scheduled" },
      data: { status: "skipped" },
    });
    return;
  }
  // O que saiu fica como enviado, mesmo que o horário tenha sido cancelado neste meio-tempo.
  const [reminder] = await db.reminder.updateManyAndReturn({
    where: { tenantId, id },
    data: { status: "sent", sentAt: delivery.sentAt },
    select: { appointmentId: true },
  });
  const content = delivery.draft?.content;
  const asked = content?.kind === "appointment_reminder" && content.asksForConfirmation;
  if (reminder && asked) await awaitConfirmation(db, tenantId, reminder.appointmentId);
}

/** O lembrete não chegou, mesmo que o provedor já o tivesse aceitado. */
export async function failReminder(
  db: TenantDb,
  { tenantId, payload }: DueReminder,
): Promise<void> {
  await db.reminder.updateMany({
    where: { tenantId, id: payload.reminderId, status: { in: ["scheduled", "sent"] } },
    data: { status: "failed" },
  });
}
