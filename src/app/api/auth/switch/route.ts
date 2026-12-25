import { switchBusiness } from "@/server/modules/auth/businesses";
import { switchBody } from "@/server/modules/auth/input";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { readSessionToken, sessionCookie } from "@/server/modules/auth/session-cookie";

/** Passa a trabalhar em outro negócio da mesma pessoa. */
export const POST = protectedRoute(
  { permission: null, body: switchBody },
  async ({ principal, request, body }) => {
    const current = readSessionToken(request.headers) ?? "";
    const token = await switchBusiness(current, principal.user.id, body.tenantId);
    return new Response(null, { status: 204, headers: { "set-cookie": sessionCookie(token) } });
  },
);
