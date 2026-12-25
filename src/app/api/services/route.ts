import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { serviceBody } from "@/server/modules/catalog/input";
import { createService } from "@/server/modules/catalog/services";
import { requestKey } from "@/server/platform/idempotency";

export const POST = protectedRoute(
  { permission: "catalog.manage", body: serviceBody },
  async ({ principal, request, body }) => {
    const key = requestKey(request, "service.create", principal.membershipId);
    const service = await createService(principal.tenantId, body, actorOf(principal), key);
    return Response.json({ service }, { status: 201 });
  },
);
