import { resetRequestBody } from "@/server/modules/auth/input";
import { requestPasswordReset } from "@/server/modules/auth/password-reset";
import { route } from "@/server/platform/http/route";

/** Responde igual para quem tem conta e para quem não tem. */
export const POST = route({ body: resetRequestBody }, async ({ body, clientIp }) => {
  await requestPasswordReset(body.email, clientIp);
  return new Response(null, { status: 204 });
});
