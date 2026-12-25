import { inviteTokenBody } from "@/server/modules/auth/input";
import { previewInvite } from "@/server/modules/auth/invites";
import { route } from "@/server/platform/http/route";

/** Por POST para o segredo do link ir no corpo: em um GET ele cairia nos logs de acesso. */
export const POST = route({ body: inviteTokenBody }, async ({ body, clientIp }) =>
  Response.json({ invite: await previewInvite(body.token, clientIp) }),
);
