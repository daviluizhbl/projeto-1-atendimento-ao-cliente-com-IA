import { updateAiSettings } from "@/server/modules/ai/settings";
import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { aiSettingsChanges } from "@/server/modules/business/input";

export const PATCH = protectedRoute(
  { permission: "ai.manage", body: aiSettingsChanges },
  async ({ principal, body }) =>
    Response.json({
      settings: await updateAiSettings(principal.tenantId, body, actorOf(principal)),
    }),
);
