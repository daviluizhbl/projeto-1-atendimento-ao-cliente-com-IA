import { createHash } from "node:crypto";
import {
  RateLimiterMemory,
  RateLimiterRedis,
  type RateLimiterAbstract,
  type RateLimiterRes,
} from "rate-limiter-flexible";
import { RateLimitedError } from "@/server/platform/errors";
import { getRedis } from "@/server/platform/redis";
import { singleton } from "@/server/platform/singleton";

const WINDOW_SECONDS = 15 * 60;
export const MAX_FAILURES_PER_ACCOUNT = 5;
export const MAX_FAILURES_PER_IP = 30;

interface Attempt {
  email: string;
  ip: string;
}

/**
 * Conta a tentativa antes de conferir a senha: contar só depois deixaria passar todas as
 * que chegassem ao mesmo tempo.
 */
export async function countLoginAttempt(attempt: Attempt): Promise<void> {
  const { perAccount, perIp } = limiters();
  try {
    // Nesta ordem: quem insiste em uma conta já barrada não gasta o limite do endereço,
    // que é dividido com todos da mesma rede.
    await perAccount.consume(accountKey(attempt));
    await perIp.consume(attempt.ip);
  } catch (rejection) {
    if (rejection instanceof Error) throw rejection;
    const { msBeforeNext } = rejection as RateLimiterRes;
    throw new RateLimitedError(Math.max(1, Math.ceil(msBeforeNext / 1000)));
  }
}

/** Quem acertou a senha não fica devendo tentativas. */
export async function forgiveLoginAttempt(attempt: Attempt): Promise<void> {
  const { perAccount, perIp } = limiters();
  await Promise.all([perAccount.delete(accountKey(attempt)), perIp.reward(attempt.ip)]);
}

// E-mail + IP, e não só e-mail: senão qualquer um trancaria o dono para fora errando a
// senha dele de propósito. O hash evita guardar e-mail no Redis.
const accountKey = ({ email, ip }: Attempt): string =>
  createHash("sha256").update(`${email}|${ip}`).digest("hex");

const limiters = () =>
  singleton("login-throttle", () => ({
    perAccount: createLimiter("login:account", MAX_FAILURES_PER_ACCOUNT),
    perIp: createLimiter("login:ip", MAX_FAILURES_PER_IP),
  }));

function createLimiter(keyPrefix: string, points: number): RateLimiterAbstract {
  const limits = { keyPrefix, points, duration: WINDOW_SECONDS };
  return new RateLimiterRedis({
    ...limits,
    storeClient: getRedis(),
    // Redis fora do ar: o limite continua, contado na memória deste processo.
    insuranceLimiter: new RateLimiterMemory(limits),
  });
}
