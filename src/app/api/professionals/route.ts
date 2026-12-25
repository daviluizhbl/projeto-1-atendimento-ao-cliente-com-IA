import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { professionalBody } from "@/server/modules/catalog/input";
import { createProfessional } from "@/server/modules/catalog/professionals";
import { requestKey } from "@/server/platform/idempotency";

export const POST = protectedRoute(
  { permission: "catalog.manage", body: professionalBody },
  async ({ principal, request, body }) => {
    const { tenantId, membershipId } = principal;
    const key = requestKey(request, "professional.create", membershipId);
    const professional = await createProfessional(tenantId, body, actorOf(principal), key);
    return Response.json({ professional }, { status: 201 });
  },
);
