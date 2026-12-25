import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { channelBody } from "@/server/modules/business/input";
import { setChannelActive } from "@/server/modules/messaging/channels";
import { idParams } from "@/server/platform/http/fields";

/** Liga ou desliga um número. Devolve todos: ligar um desliga os outros. */
export const PUT = protectedRoute(
  { permission: "business.manage", params: idParams, body: channelBody },
  async ({ principal, params, body }) =>
    Response.json({
      channels: await setChannelActive(
        principal.tenantId,
        params.id,
        body.active,
        actorOf(principal),
      ),
    }),
);
