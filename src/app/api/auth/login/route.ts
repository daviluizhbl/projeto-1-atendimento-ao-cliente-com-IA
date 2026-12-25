import { loginSchema } from "@/server/modules/auth/input";
import { login } from "@/server/modules/auth/login";
import { readSessionToken, sessionCookie } from "@/server/modules/auth/session-cookie";
import { closeSession } from "@/server/modules/auth/sessions";
import { route } from "@/server/platform/http/route";

export const POST = route({ body: loginSchema }, async ({ request, body, clientIp }) => {
  const token = await login(body, clientIp);
  // O cookie antigo vai ser substituído: sem isto, a sessão dele valeria até vencer.
  const previous = readSessionToken(request.headers);
  if (previous) await closeSession(previous);
  return new Response(null, { status: 204, headers: { "set-cookie": sessionCookie(token) } });
});
