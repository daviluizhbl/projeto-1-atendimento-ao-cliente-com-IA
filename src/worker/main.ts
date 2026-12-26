import { exitIfEnvIsInvalid } from "@/server/platform/config/env";
import { getLogger } from "@/server/platform/logging/logger";
import { beat } from "./heartbeat";
import { startWorker } from "./start-worker";

/** Folga para terminar um envio em andamento. O que passar disso é retomado por outro worker. */
const SHUTDOWN_LIMIT_MS = 20_000;

exitIfEnvIsInvalid();
const worker = startWorker({ onSweep: beat });
getLogger().info("worker no ar");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => void shutDown(signal));
}

async function shutDown(signal: NodeJS.Signals): Promise<void> {
  getLogger().info({ signal }, "encerrando o worker");
  setTimeout(() => process.exit(1), SHUTDOWN_LIMIT_MS).unref();
  await worker.stop();
  getLogger().info("worker encerrado");
  process.exit(0);
}
