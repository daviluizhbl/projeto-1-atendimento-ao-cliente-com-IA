import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { customerChanges, updateCustomer } from "@/server/modules/customers/directory";
import { idParams } from "@/server/platform/http/fields";

export const PATCH = protectedRoute(
  { permission: "customers.manage", params: idParams, body: customerChanges },
  async ({ principal, params, body }) =>
    Response.json({
      customer: await updateCustomer(principal.tenantId, params.id, body, actorOf(principal)),
    }),
);
