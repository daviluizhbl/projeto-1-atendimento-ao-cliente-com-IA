import type { MemberRole } from "@/generated/prisma/enums";

const STAFF = ["schedule.read.own", "schedule.write.own"] as const;

const ADMIN = [
  ...STAFF,
  "schedule.read.all",
  "schedule.write.all",
  "catalog.manage",
  "business.manage",
  "team.manage",
  "customers.manage",
  "inbox.manage",
  "ai.manage",
] as const;

const OWNER = [...ADMIN, "owners.manage", "privacy.manage"] as const;

export type Permission = (typeof OWNER)[number];

const BY_ROLE: Record<MemberRole, readonly Permission[]> = {
  owner: OWNER,
  admin: ADMIN,
  staff: STAFF,
};

export function permissionsOf(member: {
  role: MemberRole;
  canViewAllSchedules: boolean;
}): ReadonlySet<Permission> {
  const permissions = new Set<Permission>(BY_ROLE[member.role]);
  if (member.canViewAllSchedules) permissions.add("schedule.read.all");
  return permissions;
}
