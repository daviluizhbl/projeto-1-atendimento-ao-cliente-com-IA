import { visitorRoute } from "@/server/modules/public-page/public-route";
import { actorOf, mustOwn } from "@/server/modules/public-page/visitor";
import { idParams } from "@/server/modules/scheduling/input";
import { declineOffer } from "@/server/modules/scheduling/waitlist/offers";

/** Recusa este horário e continua na lista. */
export const POST = visitorRoute({ params: idParams }, async ({ business, visitor, params }) => {
  await declineOffer({
    tenantId: business.tenantId,
    offerId: params.id,
    actor: actorOf(visitor),
    authorize: mustOwn(visitor),
  });
  return new Response(null, { status: 204 });
});
