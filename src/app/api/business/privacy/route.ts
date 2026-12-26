import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { periodsChanges, updatePeriods } from "@/server/modules/privacy/periods";

export const PATCH = protectedRoute(
  { permission: "privacy.manage", body: periodsChanges },
  async ({ principal, body }) =>
    Response.json({ periods: await updatePeriods(principal.tenantId, body, actorOf(principal)) }),
);
