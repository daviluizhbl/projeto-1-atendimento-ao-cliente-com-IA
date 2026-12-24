import { expiredSessionCookie, readSessionToken } from "@/server/modules/auth/session-cookie";
import { closeSession } from "@/server/modules/auth/sessions";
import { route } from "@/server/platform/http/route";

/** Sair funciona mesmo com a sessão já vencida: o cookie é apagado de qualquer forma. */
export const POST = route({}, async ({ request }) => {
  const token = readSessionToken(request.headers);
  if (token) await closeSession(token);
  return new Response(null, { status: 204, headers: { "set-cookie": expiredSessionCookie() } });
});
