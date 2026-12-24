import type { AppointmentStatus } from "@/generated/prisma/enums";
import type { InstantRange } from "@/lib/time";
import { withTenant } from "@/server/platform/db";

export interface AgendaItem {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  customerName: string | null;
  serviceName: string;
  professionalId: string;
  professionalName: string;
}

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
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        professionalId: true,
        customer: { select: { name: true } },
        service: { select: { name: true } },
        professional: { select: { name: true } },
      },
    }),
  );

  return appointments.map(({ customer, service, professional, ...appointment }) => ({
    ...appointment,
    customerName: customer.name,
    serviceName: service.name,
    professionalName: professional.name,
  }));
}
