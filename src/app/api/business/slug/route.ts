import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { slugBody } from "@/server/modules/business/input";
import { changeSlug } from "@/server/modules/business/profile";

export const PUT = protectedRoute(
  { permission: "business.manage", body: slugBody },
  async ({ principal, body }) => {
    await changeSlug(principal.tenantId, body.slug, actorOf(principal));
    return Response.json({ slug: body.slug });
  },
);
