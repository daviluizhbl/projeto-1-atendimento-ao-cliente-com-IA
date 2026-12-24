import { z } from "zod";
import {
  DeliveryError,
  type Contact,
  type MessageContent,
  type MessagingProvider,
} from "../provider";
import { CODE_TEMPLATE, TEMPLATE_LANGUAGE, wordingOf } from "../wording";
import { nameOf, problemOf } from "./error-codes";

const accepted = z.object({ messages: z.tuple([z.object({ id: z.string() })]) });
const refused = z.object({ error: z.object({ code: z.int() }) });

export interface CloudApi {
  accessToken: string;
  /** Ex.: v27.0. */
  version: string;
  baseUrl?: string;
}

/** Cloud API da Meta: https://developers.facebook.com/docs/whatsapp/cloud-api */
export const createCloudProvider = ({
  accessToken,
  version,
  baseUrl = "https://graph.facebook.com",
}: CloudApi): MessagingProvider => ({
  name: "whatsapp_cloud",

  async send({ from, to, idempotencyKey, content }, signal) {
    const response = await fetch(`${baseUrl}/${version}/${encodeURIComponent(from)}/messages`, {
      method: "POST",
      signal,
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        ...recipientOf(to),
        // A Meta não descarta repetição. Isto volta no aviso de entrega e é por onde sabemos
        // que a mensagem saiu, mesmo que o worker tenha morrido antes de anotar.
        biz_opaque_callback_data: idempotencyKey,
        ...bodyOf(content),
      }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) throw failureOf(response.status, body);
    // Aceita sem um ID legível continua aceita: falhar aqui a mandaria de novo.
    return { externalId: accepted.safeParse(body).data?.messages[0].id ?? null };
  },
});

const recipientOf = ({ phone, whatsappUserId }: Contact) =>
  phone ? { to: phone } : { recipient: whatsappUserId };

function bodyOf(content: MessageContent): object {
  switch (content.kind) {
    case "text":
      return { type: "text", text: { body: content.text } };
    case "verification_code":
      // O modelo de autenticação exige o código duas vezes: no texto e no botão de copiar.
      return template(CODE_TEMPLATE, [
        { type: "body", parameters: [asText(content.code)] },
        { type: "button", sub_type: "url", index: "0", parameters: [asText(content.code)] },
      ]);
    case "appointment_reminder":
    case "waitlist_offer":
    case "appointment_notice": {
      const { template: name, parameters } = wordingOf(content);
      return template(name, [{ type: "body", parameters: parameters.map(asText) }]);
    }
  }
}

const asText = (text: string) => ({ type: "text", text });

const template = (name: string, components: object[]) => ({
  type: "template",
  template: { name, language: { code: TEMPLATE_LANGUAGE }, components },
});

function failureOf(status: number, body: unknown): DeliveryError {
  const code = refused.safeParse(body).data?.error.code;
  return code === undefined
    ? new DeliveryError(`http_${status}`, "temporary")
    : new DeliveryError(nameOf(code), problemOf(code));
}
