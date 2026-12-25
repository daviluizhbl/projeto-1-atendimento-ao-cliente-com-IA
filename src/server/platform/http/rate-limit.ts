import {
  RateLimiterMemory,
  RateLimiterRedis,
  type RateLimiterAbstract,
  type RateLimiterRes,
} from "rate-limiter-flexible";
import { RateLimitedError } from "../errors";
import { getRedis, isRedisReachable } from "../redis";
import { singleton } from "../singleton";

export interface RateLimit {
  /** Aparece na chave do Redis: cada limite conta separado. */
  name: string;
  points: number;
  seconds: number;
}

/**
 * O contador de um limite: no Redis ou, com ele fora do ar, na memória deste processo.
 * A chave (IP, pessoa) fica gravada no Redis: dado pessoal só entra com hash.
 */
export function rateLimiter({ name, points, seconds }: RateLimit): RateLimiterAbstract {
  const { inRedis, inMemory } = singleton(`rate-limit:${name}`, () => {
    const limits = { keyPrefix: name, points, duration: seconds };
    const spare = new RateLimiterMemory(limits);
    return {
      inMemory: spare,
      inRedis: new RateLimiterRedis({
        ...limits,
        storeClient: getRedis(),
        insuranceLimiter: spare,
      }),
    };
  });
  // Com a conexão sabidamente caída, nem tenta: cada requisição esperaria o comando vencer.
  return isRedisReachable() ? inRedis : inMemory;
}

/** Conta um uso. Quem passou do limite recebe 429 com o tempo de espera. */
export async function countUse(limit: RateLimit, key: string): Promise<void> {
  try {
    await rateLimiter(limit).consume(key);
  } catch (rejection) {
    if (rejection instanceof Error) throw rejection;
    throw limitedBy(rejection as RateLimiterRes);
  }
}

/** Recusa quem já esgotou o limite, sem contar mais um uso. */
export async function requireRoom(limit: RateLimit, key: string): Promise<void> {
  const usage = await rateLimiter(limit).get(key);
  if (usage && usage.remainingPoints <= 0) throw limitedBy(usage);
}

const limitedBy = ({ msBeforeNext }: RateLimiterRes): RateLimitedError =>
  new RateLimitedError(Math.max(1, Math.ceil(msBeforeNext / 1000)));
