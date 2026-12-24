import { createHmac } from "node:crypto";
import { sameSecret } from "@/server/platform/crypto";

/** A Meta assina o corpo exatamente como o enviou: conferir depois de interpretá-lo falharia. */
export const signatureOf = (body: Uint8Array, appSecret: string): string =>
  `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`;

/** O formato dela. Sem isto, não vale a pena nem ler o corpo. */
export const SIGNATURE = /^sha256=[0-9a-f]{64}$/;

export const isSignedByMeta = (body: Uint8Array, signature: string, appSecret: string): boolean =>
  sameSecret(signature, signatureOf(body, appSecret));
