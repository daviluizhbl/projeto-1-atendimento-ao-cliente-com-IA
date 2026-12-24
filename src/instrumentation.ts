import type { Instrumentation } from "next";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Variável errada derruba o processo na partida, e não na primeira requisição.
  const { getEnv } = await import("@/server/platform/config/env");
  getEnv();
}

/** Erro ao renderizar página. As rotas HTTP registram os próprios erros. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getLogger } = await import("@/server/platform/logging/logger");
  getLogger().error(
    {
      err: error,
      correlationId: request.headers["x-correlation-id"],
      route: context.routePath,
    },
    "erro não tratado ao renderizar",
  );
};
