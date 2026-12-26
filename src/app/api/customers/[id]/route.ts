import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { customerChanges, updateCustomer } from "@/server/modules/customers/directory";
import { eraseCustomer } from "@/server/modules/privacy/erase-customer";
import { idParams } from "@/server/platform/http/fields";

export const PATCH = protectedRoute(
  { permission: "customers.manage", params: idParams, body: customerChanges },
  async ({ principal, params, body }) =>
    Response.json({
      customer: await updateCustomer(principal.tenantId, params.id, body, actorOf(principal)),
    }),
);

/** Apaga os dados pessoais. O histórico da agenda fica, sem dizer de quem era. */
export const DELETE = protectedRoute(
  { permission: "privacy.manage", params: idParams },
  async ({ principal, params }) => {
    await eraseCustomer(principal.tenantId, params.id, actorOf(principal));
    return new Response(null, { status: 204 });
  },
);
