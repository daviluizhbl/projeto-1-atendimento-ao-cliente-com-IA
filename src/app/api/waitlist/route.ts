import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { reachableAgenda } from "@/server/modules/scheduling/access";
import { staffWaitBody } from "@/server/modules/scheduling/input";
import { joinWaitlist } from "@/server/modules/scheduling/waitlist/join";
import { listWaitlist } from "@/server/modules/scheduling/waitlist/list-waitlist";
import { requestKey } from "@/server/platform/idempotency";

/** Quem só cuida da própria agenda vê apenas quem espera por ele. */
export const GET = protectedRoute({ permission: "schedule.read.own" }, async ({ principal }) => {
  const professionalId = reachableAgenda(principal, "read", null);
  return Response.json({ entries: await listWaitlist(principal.tenantId, { professionalId }) });
});

export const POST = protectedRoute(
  { permission: "schedule.write.own", body: staffWaitBody },
  async ({ principal, request, body }) => {
    const { tenantId, membershipId } = principal;
    const professionalId = reachableAgenda(principal, "write", body.professionalId);
    const id = await joinWaitlist(
      { ...body, tenantId, professionalId, actor: actorOf(principal) },
      requestKey(request, "waitlist.join", membershipId),
    );
    return Response.json({ id }, { status: 201 });
  },
);
