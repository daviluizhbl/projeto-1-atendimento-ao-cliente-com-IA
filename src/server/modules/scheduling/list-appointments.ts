import type { InstantRange } from "@/lib/time";
import { withTenant } from "@/server/platform/db";
import { AGENDA_ITEM, toAgendaItem, type AgendaItem } from "./agenda-item";

/** Agendamentos que começam no período. Sem profissional, os de todos. */
export async function listAppointments(
  tenantId: string,
  { start, end }: InstantRange,
  professionalId: string | null,
): Promise<AgendaItem[]> {
  const appointments = await withTenant(tenantId, (db) =>
    db.appointment.findMany({
      where: {
        tenantId,
        startsAt: { gte: start, lt: end },
        // O horário antigo de uma remarcação já aparece no agendamento novo.
        status: { not: "rescheduled" },
        ...(professionalId !== null && { professionalId }),
      },
      orderBy: [{ startsAt: "asc" }, { professional: { name: "asc" } }],
      select: AGENDA_ITEM,
    }),
  );
  return appointments.map(toAgendaItem);
}
