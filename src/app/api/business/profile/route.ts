import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { profileBody } from "@/server/modules/business/input";
import { updateProfile } from "@/server/modules/business/profile";

/** Devolve também os agendamentos que a troca de fuso deixou fora do expediente. */
export const PUT = protectedRoute(
  { permission: "business.manage", body: profileBody },
  async ({ principal, body }) =>
    Response.json(await updateProfile(principal.tenantId, body, actorOf(principal))),
);
