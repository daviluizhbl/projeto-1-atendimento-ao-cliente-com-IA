import { inviteBody } from "@/server/modules/auth/input";
import { inviteMember } from "@/server/modules/auth/invites";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { requestKey } from "@/server/platform/idempotency";

/** O link vai só para o e-mail: quem convida nunca o vê. */
export const POST = protectedRoute(
  { permission: "team.manage", body: inviteBody },
  async ({ principal, request, body }) => {
    const key = requestKey(request, "invite.create", principal.membershipId);
    return Response.json({ invite: await inviteMember(principal, body, key) }, { status: 201 });
  },
);
