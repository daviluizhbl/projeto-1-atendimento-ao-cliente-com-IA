import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { exportCustomer } from "@/server/modules/privacy/export-customer";
import { idParams } from "@/server/platform/http/fields";

/** Tudo o que se guarda sobre um cliente. É POST porque fica registrado quem pediu. */
export const POST = protectedRoute(
  { permission: "privacy.manage", params: idParams },
  async ({ principal, params }) =>
    Response.json({
      data: await exportCustomer(principal.tenantId, params.id, actorOf(principal)),
    }),
);
