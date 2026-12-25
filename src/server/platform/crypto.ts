import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** 256 bits: não se adivinha. Só existe no cookie de quem o recebeu. */
export const createToken = (): string => randomBytes(32).toString("base64url");

/** Para guardar ou comparar sem revelar o original. */
export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Compara sem que o tempo de resposta conte quantos caracteres estavam certos. */
export const sameSecret = (received: string, expected: string): boolean =>
  timingSafeEqual(Buffer.from(sha256(received)), Buffer.from(sha256(expected)));
