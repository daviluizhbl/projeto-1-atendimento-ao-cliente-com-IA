import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { serviceChanges } from "@/server/modules/catalog/input";
import { updateService } from "@/server/modules/catalog/services";
import { idParams } from "@/server/platform/http/fields";

/** Devolve também os agendamentos que perderam quem os atenderia, ou o próprio serviço. */
export const PATCH = protectedRoute(
  { permission: "catalog.manage", params: idParams, body: serviceChanges },
  async ({ principal, params, body }) =>
    Response.json(await updateService(principal.tenantId, params.id, body, actorOf(principal))),
);
