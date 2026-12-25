import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { policiesBody } from "@/server/modules/business/input";
import { updatePolicies } from "@/server/modules/business/policies";

export const PUT = protectedRoute(
  { permission: "business.manage", body: policiesBody },
  async ({ principal, body }) =>
    Response.json({ policies: await updatePolicies(principal.tenantId, body, actorOf(principal)) }),
);
