import { addMinutes } from "date-fns";
import type { z } from "zod";
import { requireEmail, sendEmail } from "@/server/modules/email/send-email";
import { getEnv } from "@/server/platform/config/env";
import { createToken, sha256 } from "@/server/platform/crypto";
import { withSystem, type SystemDb } from "@/server/platform/db";
import { countUse } from "@/server/platform/http/rate-limit";
import { getLogger } from "@/server/platform/logging/logger";
import { InvalidResetError } from "./errors";
import type { resetBody } from "./input";
import { dismissAttack, forgiveLoginAttempt } from "./login-throttle";
import { hashPassword } from "./passwords";

export const RESET_MINUTES = 60;

/** Cada pedido é um e-mail na caixa de alguém que pode não ter pedido nada. */
export const RESETS_PER_ACCOUNT = { name: "reset:account", points: 5, seconds: 60 * 60 };
export const RESETS_PER_IP = { name: "reset:ip", points: 20, seconds: 60 * 60 };
const ATTEMPTS_PER_IP = { name: "reset:attempt", points: 30, seconds: 15 * 60 };

/**
 * Pede o link de senha nova. Quem pede recebe sempre a mesma resposta, e antes de sabermos se a
 * conta existe: esperar pelo e-mail contaria, pela demora, quem é cliente do sistema.
 */
export async function requestPasswordReset(email: string, ip: string): Promise<void> {
  requireEmail();
  await countUse(RESETS_PER_IP, ip);
  await countUse(RESETS_PER_ACCOUNT, sha256(email));
  void sendResetLink(email).catch((error: unknown) =>
    getLogger().error({ err: error }, "o link de senha nova não saiu"),
  );
}

/** Um link por vez, que o banco cobra: pedir outro troca o que estava lá. */
export const resetLinkTo = (token: string, now: Date) => ({
  tokenHash: sha256(token),
  createdAt: now,
  expiresAt: addMinutes(now, RESET_MINUTES),
  usedAt: null,
});

/** Depois do #: o navegador não manda esse trecho ao servidor, então ele não cai em log. */
export const resetUrl = (appUrl: string, token: string): string =>
  `${appUrl}/redefinir-senha#${token}`;

export async function sendResetLink(email: string, now = new Date()): Promise<void> {
  const token = createToken();
  const isKnown = await withSystem(async (db) => {
    const user = await db.user.findUnique({
      where: { email, disabledAt: null },
      select: { id: true },
    });
    if (!user) return false;
    const link = resetLinkTo(token, now);
    await db.passwordReset.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...link },
      update: link,
      select: { id: true },
    });
    return true;
  });
  if (!isKnown) return;
  const url = resetUrl(getEnv().APP_URL, token);
  await sendEmail({ to: email, content: { kind: "password_reset", url } });
}

/** Troca a senha. Quem estava com a conta aberta em outro aparelho sai, por gatilho no banco. */
export async function resetPassword(
  { token, password }: z.infer<typeof resetBody>,
  ip: string,
  now = new Date(),
): Promise<void> {
  await countUse(ATTEMPTS_PER_IP, ip);
  // Antes do hash, que é lento de propósito: link inventado não gasta processador.
  await withSystem((db) => findReset(db, token, now));
  const passwordHash = await hashPassword(password);

  const email = await withSystem(async (db) => {
    const { user } = await findReset(db, token, now);
    // Nesta ordem: o banco só deixa trocar a senha enquanto o pedido está em aberto.
    const changed = await db.user.updateMany({ where: { id: user.id }, data: { passwordHash } });
    const used = await db.passwordReset.updateMany({
      where: { tokenHash: sha256(token), usedAt: null },
      data: { usedAt: now },
    });
    // Neste meio-tempo, outro clique o usou ou outro pedido o trocou.
    if (changed.count === 0 || used.count === 0) throw new InvalidResetError();
    return user.email;
  });
  // Quem esqueceu a senha costuma chegar aqui já barrado por errar demais.
  await Promise.all([forgiveLoginAttempt({ email, ip }), dismissAttack(email)]);
}

async function findReset(db: SystemDb, token: string, now: Date) {
  const reset = await db.passwordReset.findUnique({
    where: { tokenHash: sha256(token), usedAt: null, expiresAt: { gt: now } },
    select: { user: { select: { id: true, email: true, disabledAt: true } } },
  });
  if (!reset || reset.user.disabledAt) throw new InvalidResetError();
  return reset;
}
