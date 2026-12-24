import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieName } from "@/server/modules/auth/session-cookie";
import { CORRELATION_HEADER, resolveCorrelationId } from "@/server/platform/http/correlation";

/**
 * Dá um correlation ID a toda requisição e evita montar o painel para quem não tem cookie.
 *
 * Não é o controle de acesso: um cookie inventado passa por aqui. Quem valida a sessão é a
 * página ou a rota, no banco.
 */
export function proxy(request: NextRequest): NextResponse {
  const isPanel = /^\/painel(\/|$)/.test(request.nextUrl.pathname);
  if (isPanel && !request.cookies.has(sessionCookieName())) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const correlationId = resolveCorrelationId(request.headers);
  const headers = new Headers(request.headers);
  headers.set(CORRELATION_HEADER, correlationId);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(CORRELATION_HEADER, correlationId);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
