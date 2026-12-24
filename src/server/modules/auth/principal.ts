import type { MemberRole } from "@/generated/prisma/enums";
import { ForbiddenError } from "@/server/platform/errors";
import type { Permission } from "./permissions";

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

export function requirePermission(principal: Principal, permission: Permission): void {
  if (!principal.permissions.has(permission)) throw new ForbiddenError();
}

export type ScheduleScope =
  { kind: "all" } | { kind: "own"; professionalId: string } | { kind: "none" };

/** Quais agendas a pessoa pode ver. */
export function readableSchedule(principal: Principal): ScheduleScope {
  if (principal.permissions.has("schedule.read.all")) return { kind: "all" };
  // Conta de equipe sem profissional ligado não tem agenda própria: não vê nenhuma.
  if (principal.professionalId === null) return { kind: "none" };
  return { kind: "own", professionalId: principal.professionalId };
}
