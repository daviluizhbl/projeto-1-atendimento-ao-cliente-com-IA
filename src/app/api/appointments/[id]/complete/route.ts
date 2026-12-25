import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { requireAgenda } from "@/server/modules/scheduling/access";
import { completionBody } from "@/server/modules/scheduling/input";
import { completeAppointment } from "@/server/modules/scheduling/outcome";
import { idParams } from "@/server/platform/http/fields";

/** O cliente foi atendido. Com `endedAt`, o que sobrou do horário volta para a agenda. */
export const POST = protectedRoute(
  { permission: "schedule.write.own", params: idParams, body: completionBody },
  async ({ principal, params, body }) => {
    const appointment = await completeAppointment({
      ...body,
      tenantId: principal.tenantId,
      appointmentId: params.id,
      actor: actorOf(principal),
      authorize: ({ professionalId }) => requireAgenda(principal, "write", professionalId),
    });
    return Response.json({ appointment });
  },
);
