import { receiveNotification } from "@/server/modules/conversations/webhook-intake";
import { admitHandshake, admitNotification } from "@/server/modules/messaging/whatsapp/admit-meta";
import { guardedRoute } from "@/server/platform/http/route";

export const GET = guardedRoute(
  admitHandshake,
  {},
  async (_, challenge) => new Response(challenge, { headers: { "content-type": "text/plain" } }),
);

export const POST = guardedRoute(admitNotification, {}, async (_, body) => {
  await receiveNotification(body);
  return Response.json({ received: true });
});
