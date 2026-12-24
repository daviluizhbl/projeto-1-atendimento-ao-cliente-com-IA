import type { AppointmentStatus } from "@/generated/prisma/enums";
import { localDayRange } from "@/lib/time";
import { scheduleScope, type Principal } from "@/server/modules/auth/principal";
import { withTenant } from "@/server/platform/db";

export interface AgendaItem {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  customerName: string | null;
  serviceName: string;
  professionalName: string;
}

/** Agendamentos do dia local do negócio que a pessoa tem permissão de ver. */
export async function listDayAgenda(principal: Principal, now = new Date()): Promise<AgendaItem[]> {
  const scope = scheduleScope(principal, "read");
  if (scope.kind === "none") return [];

  const { tenantId, tenant } = principal;
  const { start, end } = localDayRange(now, tenant.timezone);

  const appointments = await withTenant(tenantId, (db) =>
    db.appointment.findMany({
      where: {
        tenantId,
        startsAt: { gte: start, lt: end },
        // O horário antigo de uma remarcação já aparece no agendamento novo.
        status: { not: "rescheduled" },
        ...(scope.kind === "own" && { professionalId: scope.professionalId }),
      },
      orderBy: [{ startsAt: "asc" }, { professional: { name: "asc" } }],
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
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
