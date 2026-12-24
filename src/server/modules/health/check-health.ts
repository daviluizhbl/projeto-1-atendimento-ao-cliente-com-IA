import { isOutboxLate } from "@/server/modules/outbox/due-events";
import { withSystem } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { getRedis } from "@/server/platform/redis";

const CHECK_LIMIT_MS = 2_000;
/** O worker pega um evento em cerca de um segundo. Um minuto parado é worker fora do ar. */
const QUEUE_DELAY_LIMIT_MS = 60_000;

type CheckResult = "ok" | "down";

export interface Health {
  /** degraded: o painel funciona, mas lembretes e ofertas atrasam ou os limites usam o plano B. */
  status: "ok" | "degraded" | "down";
  checks: { database: CheckResult; redis: CheckResult; queue: CheckResult };
}

export async function checkHealth(): Promise<Health> {
  const [database, redis, queue] = await Promise.all([
    // Passa pelo mesmo caminho das consultas reais, papel de banco incluído.
    run("database", () => withSystem((db) => db.tenant.findFirst({ select: { id: true } }))),
    run("redis", () => getRedis().ping()),
    run("queue", assertQueueIsMoving),
  ]);
  const checks = { database, redis, queue };
  if (database === "down") return { status: "down", checks };
  return { status: redis === "ok" && queue === "ok" ? "ok" : "degraded", checks };
}

async function assertQueueIsMoving(): Promise<void> {
  if (await isOutboxLate(QUEUE_DELAY_LIMIT_MS)) throw new Error("há evento parado no outbox");
}

async function run(name: string, check: () => Promise<unknown>): Promise<CheckResult> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("tempo esgotado")), CHECK_LIMIT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return "ok";
  } catch (error) {
    getLogger().error({ err: error, check: name }, "verificação de saúde falhou");
    return "down";
  } finally {
    clearTimeout(timer);
  }
}
