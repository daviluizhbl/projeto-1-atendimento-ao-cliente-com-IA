import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { replyBody } from "@/server/modules/conversations/input";
import { replyToCustomer } from "@/server/modules/conversations/staff-actions";
import { idParams } from "@/server/modules/scheduling/input";
import { requestKey } from "@/server/platform/idempotency";

/** Responde ao cliente. Mandar o rascunho da IA, editado ou não, também passa por aqui. */
export const POST = protectedRoute(
  { permission: "inbox.manage", params: idParams, body: replyBody },
  async ({ principal, request, params, body }) => {
    const { tenantId, membershipId } = principal;
    const id = await replyToCustomer(
      { ...body, tenantId, conversationId: params.id, actor: actorOf(principal) },
      requestKey(request, "conversation.reply", membershipId),
    );
    return Response.json({ id }, { status: 201 });
  },
);
