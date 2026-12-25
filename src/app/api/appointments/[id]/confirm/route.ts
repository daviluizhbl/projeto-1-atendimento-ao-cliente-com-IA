import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { requireAgenda } from "@/server/modules/scheduling/access";
import { confirmAttendance } from "@/server/modules/scheduling/attendance";
import { idParams } from "@/server/platform/http/fields";

/** O cliente avisou por fora, por telefone ou no balcão, que vem. */
export const POST = protectedRoute(
  { permission: "schedule.write.own", params: idParams },
  async ({ principal, params }) => {
    const appointment = await confirmAttendance({
      tenantId: principal.tenantId,
      appointmentId: params.id,
      actor: actorOf(principal),
      authorize: ({ professionalId }) => requireAgenda(principal, "write", professionalId),
    });
    return Response.json({ appointment });
  },
);
