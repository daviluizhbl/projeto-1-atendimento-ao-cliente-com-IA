import { protectedRoute } from "@/server/modules/auth/protected-route";
import { readConversation } from "@/server/modules/conversations/inbox";
import { historyQuery } from "@/server/modules/conversations/input";
import { idParams } from "@/server/modules/scheduling/input";

export const GET = protectedRoute(
  { permission: "inbox.manage", params: idParams, query: historyQuery },
  async ({ principal, params, query }) => {
    const conversation = await readConversation(principal.tenantId, params.id, query.before);
    return Response.json({ conversation });
  },
);
