import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { requireAgenda } from "@/server/modules/scheduling/access";
import { deleteTimeBlock } from "@/server/modules/scheduling/time-blocks";
import { idParams } from "@/server/platform/http/fields";

export const DELETE = protectedRoute(
  { permission: "schedule.write.own", params: idParams },
  async ({ principal, params }) => {
    await deleteTimeBlock(principal.tenantId, params.id, actorOf(principal), ({ professionalId }) =>
      requireAgenda(principal, "write", professionalId),
    );
    return new Response(null, { status: 204 });
  },
);
