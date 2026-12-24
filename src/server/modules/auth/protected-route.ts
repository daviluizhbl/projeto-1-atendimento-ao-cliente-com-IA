import type { z } from "zod";
import { UnauthenticatedError } from "@/server/platform/errors";
import { readBody, route, type RouteHandler, type RouteInput } from "@/server/platform/http/route";
import type { Permission } from "./permissions";
import { requirePermission, type Principal } from "./principal";
import { readSessionToken } from "./session-cookie";
import { findPrincipal } from "./sessions";

export interface ProtectedRouteInput<Body> extends RouteInput<Body> {
  principal: Principal;
}

/**
 * Rota do painel: exige sessão, depois permissão e só então lê o corpo.
 *
 * `permission` é obrigatória para que esquecê-la não compile. Nulo quer dizer que basta
 * estar logado.
 */
export function protectedRoute<Body = undefined>(
  options: { permission: Permission | null; body?: z.ZodType<Body> },
  handler: (input: ProtectedRouteInput<Body>) => Promise<Response>,
): RouteHandler {
  return route({}, async (input) => {
    const principal = await authenticate(input.request);
    if (options.permission) requirePermission(principal, options.permission);
    const body = options.body ? await readBody(input.request, options.body) : (undefined as Body);
    return handler({ ...input, body, principal });
  });
}

async function authenticate(request: Request): Promise<Principal> {
  const token = readSessionToken(request.headers);
  const principal = token ? await findPrincipal(token) : null;
  if (!principal) throw new UnauthenticatedError();
  return principal;
}
