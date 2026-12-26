import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieName } from "@/server/modules/auth/session-cookie";
import { createToken } from "@/server/platform/crypto";
import { contentPolicy, POLICY_HEADER } from "@/server/platform/http/content-policy";
import { CORRELATION_HEADER, resolveCorrelationId } from "@/server/platform/http/correlation";

/**
 * Dá um correlation ID e uma política de conteúdo a toda requisição, e evita montar o painel
 * para quem não tem cookie.
 *
 * Não é o controle de acesso: um cookie inventado passa por aqui. Quem valida a sessão é a
 * página ou a rota, no banco.
 */
export function proxy(request: NextRequest): NextResponse {
  const isPanel = /^\/painel(\/|$)/.test(request.nextUrl.pathname);
  if (isPanel && !request.cookies.has(sessionCookieName())) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const added = {
    [CORRELATION_HEADER]: resolveCorrelationId(request.headers),
    // Vai também para a página: é deste cabeçalho que o Next tira o nonce de cada script.
    [POLICY_HEADER]: contentPolicy(createToken()),
  };
  const headers = new Headers(request.headers);
  for (const [name, value] of Object.entries(added)) headers.set(name, value);
  return NextResponse.next({ request: { headers }, headers: added });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
