import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { readyAnswerBody } from "@/server/modules/business/input";
import { createReadyAnswer } from "@/server/modules/business/ready-answers";
import { requestKey } from "@/server/platform/idempotency";

export const POST = protectedRoute(
  { permission: "ai.manage", body: readyAnswerBody },
  async ({ principal, request, body }) => {
    const key = requestKey(request, "ready_answer.create", principal.membershipId);
    const answer = await createReadyAnswer(principal.tenantId, body, actorOf(principal), key);
    return Response.json({ answer }, { status: 201 });
  },
);
