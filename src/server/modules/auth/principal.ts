import type { MemberRole } from "@/generated/prisma/enums";
import type { Actor } from "@/server/modules/audit/record-audit";
import { ForbiddenError } from "@/server/platform/errors";
import { permissionToGrant, type Permission } from "./permissions";

/** Quem está agindo, e em qual negócio. O tenant de uma requisição só pode sair daqui. */
export interface Principal {
  tenantId: string;
  membershipId: string;
  role: MemberRole;
  /** O profissional que esta pessoa é, se ela atende. */
  professionalId: string | null;
  permissions: ReadonlySet<Permission>;
  user: { id: string; name: string; email: string };
  tenant: { name: string; slug: string; timezone: string };
}

/** Como a pessoa aparece na auditoria. */
export const actorOf = ({ membershipId }: Principal): Actor => ({ type: "user", id: membershipId });

export function requirePermission(principal: Principal, permission: Permission): void {
  if (!principal.permissions.has(permission)) throw new ForbiddenError();
}

/**
 * Para incluir, alterar ou desativar alguém da equipe. Recebe o papel atual e o novo: quem
 * não gerencia donos não mexe em um deles nem promove alguém a dono, inclusive a si.
 */
export function requireTeamChange(principal: Principal, ...roles: MemberRole[]): void {
  for (const role of roles) requirePermission(principal, permissionToGrant(role));
}

export type ScheduleScope =
  { kind: "all" } | { kind: "own"; professionalId: string } | { kind: "none" };

/** Quais agendas a pessoa pode ver ou alterar. Ver a de todos não dá direito de alterá-la. */
export function scheduleScope(principal: Principal, action: "read" | "write"): ScheduleScope {
  if (principal.permissions.has(`schedule.${action}.all`)) return { kind: "all" };
  // Conta de equipe sem profissional ligado não tem agenda própria.
  if (principal.professionalId === null) return { kind: "none" };
  return { kind: "own", professionalId: principal.professionalId };
}
