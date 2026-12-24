import { describe, expect, it } from "vitest";
import type { MemberRole } from "@/generated/prisma/enums";
import { ForbiddenError } from "@/server/platform/errors";
import { permissionsOf } from "./permissions";
import { requireTeamChange, scheduleScope, type Principal } from "./principal";

const principal = (
  role: MemberRole,
  { professionalId = null as string | null, canViewAllSchedules = false } = {},
): Principal => ({
  tenantId: "t",
  membershipId: "m",
  role,
  professionalId,
  permissions: permissionsOf({ role, canViewAllSchedules }),
  user: { id: "u", name: "Pessoa", email: "pessoa@exemplo.test" },
  tenant: { name: "Negócio", slug: "negocio", timezone: "America/Sao_Paulo" },
});

describe("scheduleScope", () => {
  const own = { kind: "own", professionalId: "rita" };

  it.each([
    { who: principal("owner"), read: { kind: "all" }, write: { kind: "all" } },
    { who: principal("staff", { professionalId: "rita" }), read: own, write: own },
    {
      // Ver a agenda de todos não pode virar permissão para alterá-la.
      who: principal("staff", { professionalId: "rita", canViewAllSchedules: true }),
      read: { kind: "all" },
      write: own,
    },
    { who: principal("staff"), read: { kind: "none" }, write: { kind: "none" } },
  ])("$who.role lê $read.kind e altera $write.kind", ({ who, read, write }) => {
    expect(scheduleScope(who, "read")).toEqual(read);
    expect(scheduleScope(who, "write")).toEqual(write);
  });
});

describe("requireTeamChange", () => {
  it.each<{ who: MemberRole; from: MemberRole; to: MemberRole; allowed: boolean }>([
    { who: "owner", from: "admin", to: "owner", allowed: true },
    { who: "owner", from: "owner", to: "staff", allowed: true },
    { who: "admin", from: "staff", to: "admin", allowed: true },
    // Inclui o caso de o admin promover a si mesmo.
    { who: "admin", from: "admin", to: "owner", allowed: false },
    { who: "admin", from: "owner", to: "staff", allowed: false },
    { who: "admin", from: "owner", to: "owner", allowed: false },
    { who: "staff", from: "staff", to: "staff", allowed: false },
  ])("$who muda $from para $to: $allowed", ({ who, from, to, allowed }) => {
    const attempt = () => requireTeamChange(principal(who), from, to);
    if (allowed) expect(attempt).not.toThrow();
    else expect(attempt).toThrow(ForbiddenError);
  });
});
