import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { reachableAgenda, requireAgenda } from "@/server/modules/scheduling/access";
import { rescheduleBody } from "@/server/modules/scheduling/input";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { idParams } from "@/server/platform/http/fields";
import { requestKey } from "@/server/platform/idempotency";

/** Devolve o agendamento novo, que ocupa o lugar do antigo. */
export const POST = protectedRoute(
  { permission: "schedule.write.own", params: idParams, body: rescheduleBody },
  async ({ principal, request, params, body: { startsAt, professionalId } }) => {
    const appointment = await rescheduleAppointment(
      {
        tenantId: principal.tenantId,
        appointmentId: params.id,
        actor: actorOf(principal),
        source: "panel",
        startsAt,
        professionalId:
          professionalId === undefined
            ? undefined
            : reachableAgenda(principal, "write", professionalId),
        authorize: (current) => requireAgenda(principal, "write", current.professionalId),
      },
      requestKey(request, "appointment.reschedule", principal.membershipId),
    );
    return Response.json({ appointment }, { status: 201 });
  },
);
