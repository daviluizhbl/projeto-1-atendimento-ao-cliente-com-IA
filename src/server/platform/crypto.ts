import { createHash, randomBytes } from "node:crypto";

/** 256 bits: não se adivinha. Só existe no cookie de quem o recebeu. */
export const createToken = (): string => randomBytes(32).toString("base64url");

/** Para guardar ou comparar sem revelar o original. */
export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
