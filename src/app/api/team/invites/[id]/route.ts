import { revokeInvite } from "@/server/modules/auth/invites";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { idParams } from "@/server/platform/http/fields";

export const DELETE = protectedRoute(
  { permission: "team.manage", params: idParams },
  async ({ principal, params }) => {
    await revokeInvite(principal, params.id);
    return new Response(null, { status: 204 });
  },
);
