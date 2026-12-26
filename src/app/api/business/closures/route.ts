import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { closureBody } from "@/server/modules/business/input";
import { createClosure } from "@/server/modules/business/opening-hours";
import { requestKey } from "@/server/platform/idempotency";

/** Devolve também os agendamentos do dia: eles continuam valendo até alguém decidir. */
export const POST = protectedRoute(
  { permission: "business.manage", body: closureBody },
  async ({ principal, request, body }) => {
    const key = requestKey(request, "closure.create", principal.membershipId);
    const created = await createClosure(principal.tenantId, body, actorOf(principal), key);
    return Response.json(created, { status: 201 });
  },
);
