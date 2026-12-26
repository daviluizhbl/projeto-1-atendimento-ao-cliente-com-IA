import "server-only";
import type { AgendaSetup, Named } from "@/components/agenda/setup";
import { localDate } from "@/lib/time";
import { scheduleScope, type Principal } from "@/server/modules/auth/principal";
import { listProfessionals } from "@/server/modules/catalog/professionals";
import { listServices } from "@/server/modules/catalog/services";

/** O que as telas da agenda oferecem a esta pessoa, e de quem ela vê a agenda. */
export async function loadAgendaSetup(
  principal: Principal,
  today = localDate(new Date(), principal.tenant.timezone),
): Promise<{ setup: AgendaSetup; visible: Named[] }> {
  const { tenantId, tenant, permissions } = principal;
  const working = (await listProfessionals(tenantId)).filter(({ active }) => active);
  const services = (await listServices(tenantId)).filter(({ active }) => active);

  const within = (action: "read" | "write"): Named[] => {
    const scope = scheduleScope(principal, action);
    if (scope.kind === "none") return [];
    return working
      .filter(({ id }) => scope.kind === "all" || scope.professionalId === id)
      .map(({ id, name }) => ({ id, name }));
  };
  const professionals = within("write");
  const canServe = (id: string) => professionals.some((professional) => professional.id === id);

  const setup: AgendaSetup = {
    timezone: tenant.timezone,
    today,
    writes: scheduleScope(principal, "write"),
    professionals,
    services: services
      .map(({ id, name, durationMinutes, priceCents, professionalIds }) => ({
        id,
        name,
        durationMinutes,
        priceCents,
        professionalIds: professionalIds.filter(canServe),
      }))
      .filter(({ professionalIds }) => professionalIds.length > 0),
    seesCustomers: permissions.has("customers.manage"),
  };
  return { setup, visible: within("read") };
}
