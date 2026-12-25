import { protectedRoute } from "@/server/modules/auth/protected-route";
import { reachableAgenda, requireAgenda } from "@/server/modules/scheduling/access";
import { searchMoves } from "@/server/modules/scheduling/appointment-details";
import { movesQuery } from "@/server/modules/scheduling/input";
import { idParams } from "@/server/platform/http/fields";

/** Para onde este agendamento pode ir. */
export const GET = protectedRoute(
  { permission: "schedule.write.own", params: idParams, query: movesQuery },
  async ({ principal, params, query: { professionalId, ...span } }) => {
    const openings = await searchMoves(
      {
        tenantId: principal.tenantId,
        appointmentId: params.id,
        authorize: (current) => requireAgenda(principal, "write", current.professionalId),
      },
      {
        ...span,
        bookedBy: "staff",
        professionalId:
          professionalId === undefined
            ? undefined
            : reachableAgenda(principal, "write", professionalId),
      },
    );
    return Response.json({ openings });
  },
);
