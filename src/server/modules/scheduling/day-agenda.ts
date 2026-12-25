import { localDayRange } from "@/lib/time";
import { scheduleScope, type Principal } from "@/server/modules/auth/principal";
import type { AgendaItem } from "./agenda-item";
import { listAppointments } from "./list-appointments";

/** Agendamentos do dia local do negócio que a pessoa tem permissão de ver. */
export async function listDayAgenda(principal: Principal, now = new Date()): Promise<AgendaItem[]> {
  const scope = scheduleScope(principal, "read");
  if (scope.kind === "none") return [];
  const { tenantId, tenant } = principal;
  const professionalId = scope.kind === "own" ? scope.professionalId : null;
  return listAppointments(tenantId, localDayRange(now, tenant.timezone), professionalId);
}
