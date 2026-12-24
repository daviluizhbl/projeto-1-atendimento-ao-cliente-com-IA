import { protectedRoute } from "@/server/modules/auth/protected-route";
import { listConversations } from "@/server/modules/conversations/inbox";
import { inboxQuery } from "@/server/modules/conversations/input";

export const GET = protectedRoute(
  { permission: "inbox.manage", query: inboxQuery },
  async ({ principal, query }) =>
    Response.json({ conversations: await listConversations(principal.tenantId, query) }),
);
