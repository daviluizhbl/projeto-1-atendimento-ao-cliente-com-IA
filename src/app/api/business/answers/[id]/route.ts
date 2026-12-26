import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { readyAnswerChanges } from "@/server/modules/business/input";
import { deleteReadyAnswer, updateReadyAnswer } from "@/server/modules/business/ready-answers";
import { idParams } from "@/server/platform/http/fields";

export const PATCH = protectedRoute(
  { permission: "ai.manage", params: idParams, body: readyAnswerChanges },
  async ({ principal, params, body }) =>
    Response.json({
      answer: await updateReadyAnswer(principal.tenantId, params.id, body, actorOf(principal)),
    }),
);

export const DELETE = protectedRoute(
  { permission: "ai.manage", params: idParams },
  async ({ principal, params }) => {
    await deleteReadyAnswer(principal.tenantId, params.id, actorOf(principal));
    return new Response(null, { status: 204 });
  },
);
