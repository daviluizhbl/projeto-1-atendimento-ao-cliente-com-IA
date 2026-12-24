import { protectedRoute } from "@/server/modules/auth/protected-route";
import { reachableAgenda } from "@/server/modules/scheduling/access";
import { openingsQuery } from "@/server/modules/scheduling/input";
import { searchOpenings } from "@/server/modules/scheduling/search-openings";

/** Horários livres de um serviço. */
export const GET = protectedRoute(
  { permission: "schedule.read.own", query: openingsQuery },
  async ({ principal, query }) => {
    const professionalId = reachableAgenda(principal, "read", query.professionalId);
    const search = { ...query, professionalId, bookedBy: "staff" as const };
    return Response.json({ openings: await searchOpenings(principal.tenantId, search) });
  },
);
