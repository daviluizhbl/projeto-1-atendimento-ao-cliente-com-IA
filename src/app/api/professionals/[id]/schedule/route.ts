import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { weeklyScheduleBody } from "@/server/modules/scheduling/input";
import {
  getWeeklySchedule,
  replaceWeeklySchedule,
} from "@/server/modules/scheduling/weekly-schedule";
import { idParams } from "@/server/platform/http/fields";

export const GET = protectedRoute(
  { permission: "catalog.manage", params: idParams },
  async ({ principal, params }) =>
    Response.json({ schedule: await getWeeklySchedule(principal.tenantId, params.id) }),
);

/** Troca a semana inteira. Devolve também os agendamentos que ficaram fora do expediente. */
export const PUT = protectedRoute(
  { permission: "catalog.manage", params: idParams, body: weeklyScheduleBody },
  async ({ principal, params, body }) =>
    Response.json(
      await replaceWeeklySchedule(principal.tenantId, params.id, body, actorOf(principal)),
    ),
);
