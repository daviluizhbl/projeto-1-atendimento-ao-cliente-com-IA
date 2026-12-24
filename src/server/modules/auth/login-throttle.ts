import { createHash } from "node:crypto";
import { countUse, rateLimiter } from "@/server/platform/http/rate-limit";

const WINDOW_SECONDS = 15 * 60;
export const MAX_FAILURES_PER_ACCOUNT = 5;
export const MAX_FAILURES_PER_IP = 30;

const PER_ACCOUNT = {
  name: "login:account",
  points: MAX_FAILURES_PER_ACCOUNT,
  seconds: WINDOW_SECONDS,
};
const PER_IP = { name: "login:ip", points: MAX_FAILURES_PER_IP, seconds: WINDOW_SECONDS };

interface Attempt {
  email: string;
  ip: string;
}

/**
 * Conta a tentativa antes de conferir a senha: contar só depois deixaria passar todas as
 * que chegassem ao mesmo tempo.
 */
export async function countLoginAttempt(attempt: Attempt): Promise<void> {
  // Nesta ordem: quem insiste em uma conta já barrada não gasta o limite do endereço,
  // que é dividido com todos da mesma rede.
  await countUse(PER_ACCOUNT, accountKey(attempt));
  await countUse(PER_IP, attempt.ip);
}

/** Quem acertou a senha não fica devendo tentativas. */
export async function forgiveLoginAttempt(attempt: Attempt): Promise<void> {
  await Promise.all([
    rateLimiter(PER_ACCOUNT).delete(accountKey(attempt)),
    rateLimiter(PER_IP).reward(attempt.ip),
  ]);
}

// E-mail + IP, e não só e-mail: senão qualquer um trancaria o dono para fora errando a
// senha dele de propósito. O hash evita guardar e-mail no Redis.
const accountKey = ({ email, ip }: Attempt): string =>
  createHash("sha256").update(`${email}|${ip}`).digest("hex");
