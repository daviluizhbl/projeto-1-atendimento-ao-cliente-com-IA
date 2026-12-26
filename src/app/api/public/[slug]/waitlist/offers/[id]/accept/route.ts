import { visitorRoute } from "@/server/modules/public-page/public-route";
import { actorOf, mustOwn } from "@/server/modules/public-page/visitor";
import { customerAcceptBody } from "@/server/modules/scheduling/input";
import { acceptOffer } from "@/server/modules/scheduling/waitlist/offers";
import { idParams } from "@/server/platform/http/fields";
import { requestKey } from "@/server/platform/idempotency";

/** A oferta não reserva o horário: quem confirma primeiro leva. */
export const POST = visitorRoute(
  { params: idParams, body: customerAcceptBody },
  async ({ business, visitor, request, params, body }) => {
    const appointment = await acceptOffer(
      {
        ...body,
        tenantId: business.tenantId,
        offerId: params.id,
        actor: actorOf(visitor),
        authorize: mustOwn(visitor),
        source: "public_page",
      },
      requestKey(request, "waitlist_offer.accept", visitor.id),
    );
    return Response.json({ appointment }, { status: 201 });
  },
);
