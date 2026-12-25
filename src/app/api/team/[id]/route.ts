import { memberBody } from "@/server/modules/auth/input";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { updateMember } from "@/server/modules/auth/team";
import { idParams } from "@/server/platform/http/fields";

export const PUT = protectedRoute(
  { permission: "team.manage", params: idParams, body: memberBody },
  async ({ principal, params, body }) =>
    Response.json({ member: await updateMember(principal, params.id, body) }),
);
