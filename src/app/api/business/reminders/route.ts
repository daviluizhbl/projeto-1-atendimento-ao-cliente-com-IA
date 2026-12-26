import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { remindersBody } from "@/server/modules/business/input";
import { replaceReminderRules } from "@/server/modules/business/policies";

/** Troca todos os lembretes. */
export const PUT = protectedRoute(
  { permission: "business.manage", body: remindersBody },
  async ({ principal, body: { rules } }) =>
    Response.json({
      rules: await replaceReminderRules(principal.tenantId, rules, actorOf(principal)),
    }),
);
