import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { professionalBody } from "@/server/modules/catalog/input";
import { updateProfessional } from "@/server/modules/catalog/professionals";
import { idParams } from "@/server/platform/http/fields";

/** Devolve também os agendamentos que ele não vai mais atender. */
export const PUT = protectedRoute(
  { permission: "catalog.manage", params: idParams, body: professionalBody },
  async ({ principal, params, body }) =>
    Response.json(
      await updateProfessional(principal.tenantId, params.id, body, actorOf(principal)),
    ),
);
