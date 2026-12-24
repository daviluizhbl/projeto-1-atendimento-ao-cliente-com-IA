import { visitorRoute } from "@/server/modules/public-page/public-route";
import { actorOf, mustOwn } from "@/server/modules/public-page/visitor";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { idParams } from "@/server/modules/scheduling/input";

export const POST = visitorRoute({ params: idParams }, async ({ business, visitor, params }) => {
  const appointment = await cancelAppointment({
    tenantId: business.tenantId,
    appointmentId: params.id,
    actor: actorOf(visitor),
    authorize: mustOwn(visitor),
  });
  return Response.json({ appointment });
});
