import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { takeConversation } from "@/server/modules/conversations/staff-actions";
import { idParams } from "@/server/modules/scheduling/input";

/** Passa a cuidar da conversa no lugar do robô. */
export const POST = protectedRoute(
  { permission: "inbox.manage", params: idParams },
  async ({ principal, params }) => {
    const { tenantId } = principal;
    await takeConversation({ tenantId, conversationId: params.id, actor: actorOf(principal) });
    return new Response(null, { status: 204 });
  },
);
