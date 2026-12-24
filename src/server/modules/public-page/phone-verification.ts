import { randomInt } from "node:crypto";
import { z } from "zod";
import { hashPassword, passwordMatches } from "@/server/modules/auth/passwords";
import { phoneSchema } from "@/server/modules/customers/phone";
import {
  findDestination,
  isTimeout,
  MessagingUnavailableError,
  sendMessage,
} from "@/server/modules/messaging/send-message";
import { createToken, sha256 } from "@/server/platform/crypto";
import { withTenant } from "@/server/platform/db";
import { countUse, rateLimiter } from "@/server/platform/http/rate-limit";
import { InvalidCodeError } from "./errors";
import type { PublicBusiness } from "./public-business";
import { VISIT_MS } from "./visitor";

const CODE_DIGITS = 6;
const CODE_VALID_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

/** Cada código é uma mensagem paga, no telefone de alguém que pode não ter pedido nada. */
export const CODES_PER_PHONE = { name: "phone-code:phone", points: 5, seconds: 60 * 60 };
export const CODES_PER_IP = { name: "phone-code:ip", points: 20, seconds: 15 * 60 };

export const phoneBody = z.strictObject({ phone: phoneSchema });
export const codeBody = z.strictObject({
  code: z.string().regex(/^[0-9]{6}$/, `Digite os ${CODE_DIGITS} números do código.`),
});

/** Manda um código ao telefone. A resposta é a mesma para quem já é cliente e para quem não é. */
export async function sendCode(
  { tenantId, name }: PublicBusiness,
  phone: string,
  clientIp: string,
  now = new Date(),
): Promise<{ id: string; expiresAt: Date }> {
  await countUse(CODES_PER_IP, clientIp);
  const destination = await withTenant(tenantId, (db) =>
    findDestination(db, tenantId, { phone, whatsappUserId: null }),
  );
  if (!destination) throw new MessagingUnavailableError();
  const phoneKey = sha256(phone);
  await countUse(CODES_PER_PHONE, phoneKey);

  const code = String(randomInt(10 ** CODE_DIGITS)).padStart(CODE_DIGITS, "0");
  // Fora da transação: o hash é lento de propósito e prenderia uma conexão.
  const codeHash = await hashPassword(code);
  const expiresAt = new Date(now.getTime() + CODE_VALID_MS);
  const { id } = await withTenant(tenantId, (db) =>
    db.phoneVerification.create({
      data: { tenantId, phone, codeHash, expiresAt },
      select: { id: true },
    }),
  );

  const content = { kind: "verification_code" as const, businessName: name, code };
  // Direto, sem passar pelo outbox: a pessoa está na tela esperando, e o código não pode
  // ficar gravado em lugar nenhum.
  await sendMessage({ ...destination, content }, `phone_verification:${id}`).catch(
    async (error: unknown) => {
      // O que não saiu não conta. Sem resposta a tempo, pode ter saído: esse conta.
      if (!isTimeout(error)) await rateLimiter(CODES_PER_PHONE).reward(phoneKey);
      throw new MessagingUnavailableError({ cause: error });
    },
  );
  return { id, expiresAt };
}

/** Confere o código e abre a visita. Devolve o token do cookie. */
export async function confirmCode(
  { tenantId }: PublicBusiness,
  id: string,
  code: string,
  now = new Date(),
): Promise<string> {
  // Conta a tentativa antes de conferir: contar só depois deixaria passar todas as que
  // chegassem ao mesmo tempo.
  const [verification] = await withTenant(tenantId, (db) =>
    db.phoneVerification.updateManyAndReturn({
      where: {
        tenantId,
        id,
        consumedAt: null,
        expiresAt: { gt: now },
        attempts: { lt: MAX_ATTEMPTS },
      },
      data: { attempts: { increment: 1 } },
      select: { codeHash: true },
    }),
  );
  if (!(await passwordMatches(code, verification?.codeHash))) throw new InvalidCodeError();

  const token = createToken();
  const { count } = await withTenant(tenantId, (db) =>
    db.phoneVerification.updateMany({
      where: { tenantId, id, consumedAt: null },
      data: {
        consumedAt: now,
        sessionTokenHash: sha256(token),
        sessionExpiresAt: new Date(now.getTime() + VISIT_MS),
      },
    }),
  );
  // Dois acertos ao mesmo tempo: o código só vale uma vez.
  if (count === 0) throw new InvalidCodeError();
  return token;
}
