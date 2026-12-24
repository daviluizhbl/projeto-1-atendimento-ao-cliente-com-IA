import { findDestination, type Draft } from "@/server/modules/messaging/send-message";
import type { Delivery, ReceivedEvent } from "@/server/modules/outbox/process-event";
import type { TenantDb } from "@/server/platform/db";
import { APPOINTMENT_INFO, infoOf } from "./appointment-info";
import { isActive } from "./appointments";
import { awaitConfirmation, stopAwaiting } from "./attendance";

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
  const content = delivery.draft?.content;
  // O horário antes do lembrete, na ordem de quem cancela: um não pode esperar pelo outro.
  if (content?.kind === "appointment_reminder" && content.asksForConfirmation) {
    await awaitConfirmation(db, tenantId, await appointmentOf(db, tenantId, id));
  }
  // O que saiu fica como enviado, mesmo que o horário tenha sido cancelado neste meio-tempo.
  await db.reminder.updateMany({
    where: { tenantId, id },
    data: { status: "sent", sentAt: delivery.sentAt },
  });
}

/** O lembrete não chegou, mesmo que o provedor já o tivesse aceitado. */
export async function failReminder(
  db: TenantDb,
  { tenantId, payload: { reminderId: id } }: DueReminder,
): Promise<void> {
  const appointmentId = await appointmentOf(db, tenantId, id);
  const arrived = { tenantId, appointmentId, id: { not: id }, status: "sent" as const };
  const isStillAsked = (await db.reminder.count({ where: arrived })) > 0;
  if (!isStillAsked) await stopAwaiting(db, tenantId, appointmentId);
  await db.reminder.updateMany({
    where: { tenantId, id, status: { in: ["scheduled", "sent"] } },
    data: { status: "failed" },
  });
}

const appointmentOf = async (db: TenantDb, tenantId: string, id: string): Promise<string> =>
  (await db.reminder.findFirstOrThrow({ where: { tenantId, id } })).appointmentId;
