import { Redis, type RedisOptions } from "ioredis";
import { getEnv } from "../config/env";
import { getLogger } from "../logging/logger";
import { singleton } from "../singleton";

const CONNECT_LIMIT_MS = 2_000;
// Um comando leva poucos milissegundos. Esperar mais que isto só atrasaria o plano B.
const COMMAND_LIMIT_MS = 500;
const MAX_RECONNECT_DELAY_MS = 5_000;

/**
 * O Redis pode cair sem derrubar o painel: cada comando falha rápido, para que quem chama
 * use o plano B, enquanto a reconexão continua por trás.
 */
export const createRedis = (url: string): Redis =>
  connect(url, { commandTimeout: COMMAND_LIMIT_MS, maxRetriesPerRequest: 1 });

/** Para quem consome fila: fica parado esperando trabalho, então nenhum comando pode vencer. */
export const createConsumerRedis = (url: string): Redis =>
  connect(url, { maxRetriesPerRequest: null });

function connect(url: string, options: RedisOptions): Redis {
  const redis = new Redis(url, {
    connectTimeout: CONNECT_LIMIT_MS,
    retryStrategy: (attempt) => Math.min(attempt * 200, MAX_RECONNECT_DELAY_MS),
    ...options,
  });
  // Sem este ouvinte, o ioredis escreve direto no console.
  redis.on("error", (error) => getLogger().warn({ err: error }, "falha na conexão com o Redis"));
  return redis;
}

export const getRedis = (): Redis => singleton("redis", () => createRedis(getEnv().REDIS_URL));

/** Falso quando já se sabe que a conexão caiu. Enquanto conecta pela primeira vez, vale esperar. */
export const isRedisReachable = (): boolean =>
  !["close", "reconnecting", "end"].includes(getRedis().status);
