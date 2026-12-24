import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { requireAgenda } from "@/server/modules/scheduling/access";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { idParams } from "@/server/modules/scheduling/input";

export const POST = protectedRoute(
  { permission: "schedule.write.own", params: idParams },
  async ({ principal, params }) => {
    const appointment = await cancelAppointment({
      tenantId: principal.tenantId,
      appointmentId: params.id,
      actor: actorOf(principal),
      authorize: ({ professionalId }) => requireAgenda(principal, "write", professionalId),
    });
    return Response.json({ appointment });
  },
);
