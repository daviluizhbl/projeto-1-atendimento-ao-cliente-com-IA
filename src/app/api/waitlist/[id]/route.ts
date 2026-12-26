import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { requireAgenda } from "@/server/modules/scheduling/access";
import { leaveWaitlist } from "@/server/modules/scheduling/waitlist/leave";
import { idParams } from "@/server/platform/http/fields";

export const DELETE = protectedRoute(
  { permission: "schedule.write.own", params: idParams },
  async ({ principal, params }) => {
    await leaveWaitlist({
      tenantId: principal.tenantId,
      entryId: params.id,
      actor: actorOf(principal),
      authorize: ({ professionalId }) => requireAgenda(principal, "write", professionalId),
    });
    return new Response(null, { status: 204 });
  },
);
