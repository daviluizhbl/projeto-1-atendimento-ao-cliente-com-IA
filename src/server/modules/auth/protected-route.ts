import { UnauthenticatedError } from "@/server/platform/errors";
import { countUse } from "@/server/platform/http/rate-limit";
import {
  guardedRoute,
  type RouteHandler,
  type RouteInput,
  type RouteSchemas,
} from "@/server/platform/http/route";
import { SessionChangedError } from "./errors";
import type { Permission } from "./permissions";
import { requirePermission, type Principal } from "./principal";
import { readSessionToken } from "./session-cookie";
import { findPrincipal } from "./sessions";

/** Ninguém clica tanto: isto só segura uma tela em laço ou um script. */
export const PANEL_LIMIT = { name: "panel", points: 600, seconds: 60 };

export interface ProtectedRouteInput<Params, Query, Body> extends RouteInput<Params, Query, Body> {
  principal: Principal;
}

/**
 * Rota do painel: exige sessão, depois permissão e só então lê os dados.
 *
 * `permission` é obrigatória para que esquecê-la não compile. Nulo quer dizer que basta
 * estar logado.
 */
export function protectedRoute<Params = undefined, Query = undefined, Body = undefined>(
  { permission, ...schemas }: RouteSchemas<Params, Query, Body> & { permission: Permission | null },
  handler: (input: ProtectedRouteInput<Params, Query, Body>) => Promise<Response>,
): RouteHandler {
  return guardedRoute(
    async ({ request }) => {
      const principal = await authenticate(request);
      if (permission) requirePermission(principal, permission);
      await countUse(PANEL_LIMIT, principal.membershipId);
      return principal;
    },
    schemas,
    (input, principal) => handler({ ...input, principal }),
  );
}

/** De quem é a tela que faz o pedido: a pessoa em um negócio, e não só a pessoa. */
const MEMBER_HEADER = "x-member-id";

async function authenticate({ headers }: Request): Promise<Principal> {
  const token = readSessionToken(headers);
  const principal = token ? await findPrincipal(token) : null;
  if (!principal) throw new UnauthenticatedError();
  // O pedido não diz em que negócio grava, porque isso sai da sessão. Sem esta conferência, uma
  // aba que ficou para trás salvaria os dados de um negócio por cima dos de outro.
  const shown = headers.get(MEMBER_HEADER);
  if (shown !== null && shown !== principal.membershipId) throw new SessionChangedError();
  return principal;
}
