import { checkHealth } from "@/server/modules/health/check-health";
import { route } from "@/server/platform/http/route";

/** Pública, para o balanceador. Só diz o que está de pé; o motivo da falha vai para o log. */
export const GET = route({}, async () => {
  const health = await checkHealth();
  return Response.json(health, { status: health.status === "down" ? 503 : 200 });
});
