import { getEnv } from "@/server/platform/config/env";
import { sameSecret } from "@/server/platform/crypto";
import { AppError } from "@/server/platform/errors";
import { countUse, requireRoom } from "@/server/platform/http/rate-limit";
import { readLimitedBody, type Arrival } from "@/server/platform/http/route";
import { isSignedByMeta, SIGNATURE } from "./signature";

/**
 * Só conta quem erra: a Meta manda muito de poucos endereços, e recusar um aviso legítimo a
 * faria repetir. Quem passa disto nem tem o corpo lido.
 */
export const INVALID_SIGNATURES = { name: "webhook:invalid", points: 30, seconds: 60 };

/** A Meta manda até 3 MB por vez. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

class WebhookOffError extends AppError {
  constructor() {
    super("webhook_off", 503, "O WhatsApp ainda não foi configurado.");
  }
}

class NotFromMetaError extends AppError {
  constructor() {
    super("not_from_meta", 401, "Requisição recusada: não dá para saber se ela é da Meta.");
  }
}

/**
 * Antes de mandar avisos, a Meta confere se quem cadastrou o endereço conhece o segredo dele.
 * Devolve o que ela espera ler de volta.
 */
export async function admitHandshake({ request }: Arrival): Promise<string> {
  const { WHATSAPP_VERIFY_TOKEN: expected } = getEnv();
  if (!expected) throw new WebhookOffError();
  const asked = new URL(request.url).searchParams;
  const isTheirs = sameSecret(asked.get("hub.verify_token") ?? "", expected);
  if (!isTheirs || asked.get("hub.mode") !== "subscribe") throw new NotFromMetaError();
  return asked.get("hub.challenge") ?? "";
}

/** O corpo de um aviso, se foi mesmo a Meta que o assinou. */
export async function admitNotification({ request, clientIp }: Arrival): Promise<Uint8Array> {
  const { WHATSAPP_APP_SECRET: secret } = getEnv();
  if (!secret) throw new WebhookOffError();
  await requireRoom(INVALID_SIGNATURES, clientIp);
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  const body = SIGNATURE.test(signature) && (await readLimitedBody(request, MAX_BODY_BYTES));
  if (body && isSignedByMeta(body, signature, secret)) return body;
  await countUse(INVALID_SIGNATURES, clientIp);
  throw new NotFromMetaError();
}
