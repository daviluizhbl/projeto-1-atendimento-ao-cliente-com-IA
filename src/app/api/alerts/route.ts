import { protectedRoute } from "@/server/modules/auth/protected-route";
import { readAlerts } from "@/server/modules/health/alerts";

/** O painel pergunta de tempos em tempos: é o que avisa que alguém espera pela equipe. */
export const GET = protectedRoute({ permission: null }, async ({ principal }) =>
  Response.json(await readAlerts(principal)),
);
