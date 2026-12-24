import { visitorRoute } from "@/server/modules/public-page/public-route";
import { actorOf } from "@/server/modules/public-page/visitor";
import { listUpcomingAppointments } from "@/server/modules/scheduling/appointments";
import { bookAppointment } from "@/server/modules/scheduling/book";
import { customerBookingBody } from "@/server/modules/scheduling/input";
import { requestKey } from "@/server/platform/idempotency";

/** Os próximos horários de quem está vendo. */
export const GET = visitorRoute({}, async ({ business, visitor: { customerId } }) =>
  Response.json({
    appointments: customerId ? await listUpcomingAppointments(business.tenantId, customerId) : [],
  }),
);

/** Este pedido é o "sim" ao resumo que a página mostrou: nada é gravado antes dele. */
export const POST = visitorRoute(
  { body: customerBookingBody },
  async ({ business, visitor, request, body: { customerName, ...slot } }) => {
    const appointment = await bookAppointment(
      {
        ...slot,
        tenantId: business.tenantId,
        customer: { name: customerName, phone: visitor.phone },
        actor: actorOf(visitor),
        source: "public_page",
      },
      requestKey(request, "appointment.book", visitor.verificationId),
    );
    return Response.json({ appointment }, { status: 201 });
  },
);
