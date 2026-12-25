import { visitorRoute } from "@/server/modules/public-page/public-route";
import { actorOf, mustOwn } from "@/server/modules/public-page/visitor";
import { leaveWaitlist } from "@/server/modules/scheduling/waitlist/leave";
import { idParams } from "@/server/platform/http/fields";

export const DELETE = visitorRoute({ params: idParams }, async ({ business, visitor, params }) => {
  await leaveWaitlist({
    tenantId: business.tenantId,
    entryId: params.id,
    actor: actorOf(visitor),
    authorize: mustOwn(visitor),
  });
  return new Response(null, { status: 204 });
});
