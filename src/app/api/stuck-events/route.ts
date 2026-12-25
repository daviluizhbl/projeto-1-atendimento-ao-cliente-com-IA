import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { handleStuckEvents, stuckEventsBody } from "@/server/modules/outbox/stuck-events";

/** Tenta de novo ou deixa para lá o que a fila abandonou. */
export const POST = protectedRoute(
  { permission: "business.manage", body: stuckEventsBody },
  async ({ principal, body }) =>
    Response.json({ count: await handleStuckEvents(principal.tenantId, body, actorOf(principal)) }),
);
