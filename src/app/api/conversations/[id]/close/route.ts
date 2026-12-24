import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { seenBody } from "@/server/modules/conversations/input";
import { closeConversation } from "@/server/modules/conversations/staff-actions";
import { idParams } from "@/server/modules/scheduling/input";

/** Encerra a conversa. */
export const POST = protectedRoute(
  { permission: "inbox.manage", params: idParams, body: seenBody },
  async ({ principal, params, body }) => {
    const { tenantId } = principal;
    const conversationId = params.id;
    await closeConversation({ ...body, tenantId, conversationId, actor: actorOf(principal) });
    return new Response(null, { status: 204 });
  },
);
