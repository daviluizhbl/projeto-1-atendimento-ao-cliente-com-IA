import { login, loginSchema } from "@/server/modules/auth/login";
import { sessionCookie } from "@/server/modules/auth/session-cookie";
import { route } from "@/server/platform/http/route";

export const POST = route({ body: loginSchema }, async ({ body, clientIp }) => {
  const token = await login(body, clientIp);
  return new Response(null, { status: 204, headers: { "set-cookie": sessionCookie(token) } });
});
