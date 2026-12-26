import { sha256 } from "@/server/platform/crypto";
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

const DAY_SECONDS = 24 * 60 * 60;
/** Quem esqueceu a própria senha não a erra de tantos lugares em um dia. */
export const ADDRESSES_OF_AN_ATTACK = 10;
const SEEN_ADDRESS = { name: "login:seen", points: 1, seconds: DAY_SECONDS };
const ADDRESSES = {
  name: "login:addresses",
  points: ADDRESSES_OF_AN_ATTACK,
  seconds: DAY_SECONDS,
};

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

/**
 * Anota de onde veio a senha errada de uma conta. Quem ataca de muitos endereços escapa dos
 * limites acima, e barrar a conta trancaria o dono: ele é avisado. Verdadeiro só na tentativa que
 * completa o que caracteriza um ataque.
 */
export async function noteFailedAddress(attempt: Attempt): Promise<boolean> {
  const seen = await rateLimiter(SEEN_ADDRESS).penalty(accountKey(attempt));
  if (seen.consumedPoints > 1) return false;
  const addresses = rateLimiter(ADDRESSES);
  const { consumedPoints } = await addresses.penalty(sha256(attempt.email));
  if (consumedPoints !== ADDRESSES_OF_AN_ATTACK) return false;
  // A contagem começou no primeiro endereço, e o aviso vale um dia a partir de agora: sem isto, o
  // de um ataque que demorou a se completar sumiria em minutos.
  await addresses.set(sha256(attempt.email), consumedPoints, DAY_SECONDS);
  return true;
}

/** Erraram a senha desta conta a partir de muitos endereços, e isso faz menos de um dia. */
export async function isUnderAttack(email: string): Promise<boolean> {
  const usage = await rateLimiter(ADDRESSES).get(sha256(email));
  return (usage?.consumedPoints ?? 0) >= ADDRESSES_OF_AN_ATTACK;
}

/** A pessoa já sabe ou já trocou a senha. O aviso só volta se outros tantos endereços errarem. */
export async function dismissAttack(email: string): Promise<void> {
  await rateLimiter(ADDRESSES).delete(sha256(email));
}

// E-mail + IP, e não só e-mail: senão qualquer um trancaria o dono para fora errando a
// senha dele de propósito. O hash evita guardar e-mail no Redis.
const accountKey = ({ email, ip }: Attempt): string => sha256(`${email}|${ip}`);
