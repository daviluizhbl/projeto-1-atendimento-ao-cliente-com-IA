import { loginSchema } from "@/server/modules/auth/input";
import { login } from "@/server/modules/auth/login";
import { signInHere } from "@/server/modules/auth/session-cookie";
import { route } from "@/server/platform/http/route";

export const POST = route({ body: loginSchema }, async ({ request, body, clientIp }) => {
  const token = await login(body, clientIp);
  return new Response(null, { status: 204, headers: await signInHere(request, token) });
});
