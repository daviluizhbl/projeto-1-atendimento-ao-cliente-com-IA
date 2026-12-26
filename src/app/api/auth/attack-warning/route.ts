import { dismissAttack } from "@/server/modules/auth/login-throttle";
import { protectedRoute } from "@/server/modules/auth/protected-route";

/** A pessoa já viu que vêm errando a senha dela. */
export const DELETE = protectedRoute({ permission: null }, async ({ principal }) => {
  await dismissAttack(principal.user.email);
  return new Response(null, { status: 204 });
});
