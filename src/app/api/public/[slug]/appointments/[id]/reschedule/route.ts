import { visitorRoute } from "@/server/modules/public-page/public-route";
import { actorOf, mustOwn } from "@/server/modules/public-page/visitor";
import { rescheduleBody } from "@/server/modules/scheduling/input";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { idParams } from "@/server/platform/http/fields";
import { requestKey } from "@/server/platform/idempotency";

/** Devolve o agendamento novo, que ocupa o lugar do antigo. */
export const POST = visitorRoute(
  { params: idParams, body: rescheduleBody },
  async ({ business, visitor, request, params, body }) => {
    const appointment = await rescheduleAppointment(
      {
        ...body,
        tenantId: business.tenantId,
        appointmentId: params.id,
        actor: actorOf(visitor),
        source: "public_page",
        authorize: mustOwn(visitor),
      },
      requestKey(request, "appointment.reschedule", visitor.id),
    );
    return Response.json({ appointment }, { status: 201 });
  },
);
