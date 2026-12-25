import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { hoursBody } from "@/server/modules/business/input";
import { replaceOpeningHours } from "@/server/modules/business/opening-hours";

/** Troca a semana inteira. Devolve também os agendamentos que ficaram fora do expediente. */
export const PUT = protectedRoute(
  { permission: "business.manage", body: hoursBody },
  async ({ principal, body }) =>
    Response.json(await replaceOpeningHours(principal.tenantId, body.hours, actorOf(principal))),
);
