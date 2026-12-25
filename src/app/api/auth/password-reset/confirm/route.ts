import { resetBody } from "@/server/modules/auth/input";
import { resetPassword } from "@/server/modules/auth/password-reset";
import { route } from "@/server/platform/http/route";

export const POST = route({ body: resetBody }, async ({ body, clientIp }) => {
  await resetPassword(body, clientIp);
  return new Response(null, { status: 204 });
});
