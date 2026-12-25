import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { customerBody, updateCustomer } from "@/server/modules/customers/directory";
import { idParams } from "@/server/platform/http/fields";

export const PUT = protectedRoute(
  { permission: "customers.manage", params: idParams, body: customerBody },
  async ({ principal, params, body }) =>
    Response.json({
      customer: await updateCustomer(principal.tenantId, params.id, body, actorOf(principal)),
    }),
);
