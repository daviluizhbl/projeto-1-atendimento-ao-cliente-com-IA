import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { policiesChanges } from "@/server/modules/business/input";
import { updatePolicies } from "@/server/modules/business/policies";

export const PATCH = protectedRoute(
  { permission: "business.manage", body: policiesChanges },
  async ({ principal, body }) =>
    Response.json({ policies: await updatePolicies(principal.tenantId, body, actorOf(principal)) }),
);
