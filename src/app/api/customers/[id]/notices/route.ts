import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { noticesBody, setNotices } from "@/server/modules/customers/directory";
import { idParams } from "@/server/platform/http/fields";

/** Anota o que o cliente pediu por telefone ou no balcão, como se escrevesse PARAR ou RECEBER. */
export const PUT = protectedRoute(
  { permission: "customers.manage", params: idParams, body: noticesBody },
  async ({ principal, params, body }) =>
    Response.json({
      customer: await setNotices(
        principal.tenantId,
        params.id,
        body.wantsNotices,
        actorOf(principal),
      ),
    }),
);
