import { visitorRoute } from "@/server/modules/public-page/public-route";
import { mustOwn } from "@/server/modules/public-page/visitor";
import { searchMoves } from "@/server/modules/scheduling/appointment-details";
import { movesQuery } from "@/server/modules/scheduling/input";
import { idParams } from "@/server/platform/http/fields";

/** Para onde o cliente pode levar o horário dele. */
export const GET = visitorRoute(
  { params: idParams, query: movesQuery },
  async ({ business, visitor, params, query }) => {
    const target = {
      tenantId: business.tenantId,
      appointmentId: params.id,
      authorize: mustOwn(visitor),
    };
    const openings = await searchMoves(target, { ...query, bookedBy: "customer" });
    return Response.json({ openings });
  },
);
