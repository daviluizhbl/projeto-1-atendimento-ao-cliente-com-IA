import { scheduleScope, type Principal } from "@/server/modules/auth/principal";
import { ForbiddenError } from "@/server/platform/errors";

type Action = "read" | "write";

/** Recusa quem não pode ver ou alterar esta agenda. Nulo: a do negócio inteiro. */
export function requireAgenda(
  principal: Principal,
  action: Action,
  professionalId: string | null,
): void {
  const scope = scheduleScope(principal, action);
  const isOwn = scope.kind === "own" && scope.professionalId === professionalId;
  if (scope.kind !== "all" && !isOwn) throw new ForbiddenError();
}

/** Em "qualquer profissional", quem só cuida da própria agenda é o único candidato. */
export function reachableAgenda(
  principal: Principal,
  action: Action,
  professionalId: string | null,
): string | null {
  const scope = scheduleScope(principal, action);
  const chosen = professionalId ?? (scope.kind === "own" ? scope.professionalId : null);
  requireAgenda(principal, action, chosen);
  return chosen;
}
