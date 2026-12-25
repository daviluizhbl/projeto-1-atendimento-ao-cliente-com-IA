import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { deleteClosure } from "@/server/modules/business/opening-hours";
import { idParams } from "@/server/platform/http/fields";

export const DELETE = protectedRoute(
  { permission: "business.manage", params: idParams },
  async ({ principal, params }) => {
    await deleteClosure(principal.tenantId, params.id, actorOf(principal));
    return new Response(null, { status: 204 });
  },
);
