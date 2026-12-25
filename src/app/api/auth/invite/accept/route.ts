import { acceptInviteBody } from "@/server/modules/auth/input";
import { acceptInvite } from "@/server/modules/auth/invites";
import { sessionCookie } from "@/server/modules/auth/session-cookie";
import { route } from "@/server/platform/http/route";

/** `signedIn` falso: a pessoa já tinha conta e entra com a senha dela. */
export const POST = route({ body: acceptInviteBody }, async ({ body, clientIp }) => {
  const token = await acceptInvite(body, clientIp);
  return Response.json(
    { signedIn: token !== null },
    { status: 201, headers: token ? { "set-cookie": sessionCookie(token) } : {} },
  );
});
