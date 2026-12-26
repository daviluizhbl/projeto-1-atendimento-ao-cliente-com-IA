import { describe, expect, it } from "vitest";
import { permissionsOf } from "./permissions";

// A matriz está escrita por extenso de propósito: mudar um papel tem que quebrar este
// teste e passar por revisão. A versão legível fica em docs/ARCHITECTURE.md.
const EXPECTED = {
  owner: [
    "ai.manage",
    "business.manage",
    "catalog.manage",
    "customers.manage",
    "inbox.manage",
    "owners.manage",
    "privacy.manage",
    "schedule.read.all",
    "schedule.read.own",
    "schedule.write.all",
    "schedule.write.own",
    "team.manage",
  ],
  admin: [
    "ai.manage",
    "business.manage",
    "catalog.manage",
    "customers.manage",
    "inbox.manage",
    "schedule.read.all",
    "schedule.read.own",
    "schedule.write.all",
    "schedule.write.own",
    "team.manage",
  ],
  staff: ["schedule.read.own", "schedule.write.own"],
} as const;

describe("permissionsOf", () => {
  it.each(["owner", "admin", "staff"] as const)("matriz de %s", (role) => {
    expect([...permissionsOf({ role, canViewAllSchedules: false })].sort()).toEqual(EXPECTED[role]);
  });

  it("staff liberado para ver todas as agendas continua sem poder alterá-las", () => {
    const permissions = permissionsOf({ role: "staff", canViewAllSchedules: true });
    expect(permissions.has("schedule.read.all")).toBe(true);
    expect(permissions.has("schedule.write.all")).toBe(false);
  });
});
