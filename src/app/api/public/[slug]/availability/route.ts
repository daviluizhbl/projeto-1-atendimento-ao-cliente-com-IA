import { publicRoute } from "@/server/modules/public-page/public-route";
import { openingsQuery } from "@/server/modules/scheduling/input";
import { searchOpenings } from "@/server/modules/scheduling/search-openings";

/** Horários que um cliente pode marcar. */
export const GET = publicRoute({ query: openingsQuery }, async ({ business, query }) => {
  const search = { ...query, bookedBy: "customer" as const };
  return Response.json({ openings: await searchOpenings(business.tenantId, search) });
});
