import { createHmac } from "node:crypto";
import { sameSecret } from "@/server/platform/crypto";

/** A Meta assina o corpo exatamente como o enviou: conferir depois de interpretá-lo falharia. */
export const signatureOf = (body: Uint8Array, appSecret: string): string =>
  `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`;

export const isSignedByMeta = (
  body: Uint8Array,
  header: string | null,
  appSecret: string,
): boolean => header !== null && sameSecret(header, signatureOf(body, appSecret));
