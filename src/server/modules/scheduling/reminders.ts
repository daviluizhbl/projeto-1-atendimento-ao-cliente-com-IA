import { addMinutes } from "date-fns";
import { publish } from "@/server/modules/outbox/events";
import type { TenantDb } from "@/server/platform/db";

/** Um lembrete para cada regra ativa do negócio que ainda dê tempo de cumprir. */
export async function scheduleReminders(
  db: TenantDb,
  appointment: { tenantId: string; id: string; startsAt: Date },
  now: Date,
): Promise<void> {
  const { tenantId, id: appointmentId, startsAt } = appointment;
  const rules = await db.reminderRule.findMany({
    where: { tenantId, active: true },
    select: { minutesBefore: true },
  });
  const upcoming = rules
    .map(({ minutesBefore }) => ({ minutesBefore, dueAt: addMinutes(startsAt, -minutesBefore) }))
    .filter(({ dueAt }) => dueAt > now);
  if (upcoming.length === 0) return;

  const reminders = await db.reminder.createManyAndReturn({
    data: upcoming.map((reminder) => ({ tenantId, appointmentId, ...reminder })),
    select: { id: true, dueAt: true },
  });
  await publish(
    db,
    tenantId,
    reminders.map(({ id, dueAt }) => ({
      type: "reminder.due",
      payload: { reminderId: id },
      subject: id,
      availableAt: dueAt,
    })),
  );
}

/** O horário deixou de valer: o que ainda não saiu não sai mais. */
export async function skipReminders(
  db: TenantDb,
  tenantId: string,
  appointmentId: string,
): Promise<void> {
  await db.reminder.updateMany({
    where: { tenantId, appointmentId, status: "scheduled" },
    data: { status: "skipped" },
  });
}
