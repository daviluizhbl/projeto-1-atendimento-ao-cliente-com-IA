import { resendInvite } from "@/server/modules/auth/invites";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { idParams } from "@/server/platform/http/fields";

export const POST = protectedRoute(
  { permission: "team.manage", params: idParams },
  async ({ principal, params }) =>
    Response.json({ invite: await resendInvite(principal, params.id) }),
);
