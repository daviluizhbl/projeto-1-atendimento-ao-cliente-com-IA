import { randomUUID } from "node:crypto";

// Os avisos que a Meta manda ao webhook, no formato da documentação dela.

interface Sender {
  /** Só números, como a Meta manda. Ausente: a pessoa usa nome de usuário. */
  phone?: string;
  userId?: string;
  name?: string;
}

interface Inbound extends Sender {
  id?: string;
  text?: string;
  at?: Date;
  /** Substitui o conteúdo de texto, ex.: um áudio. */
  content?: { type: string } & Record<string, unknown>;
}

const inSeconds = (instant: Date): string => String(Math.floor(instant.getTime() / 1000));

const envelopeOf = (channel: string, value: object) => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "conta",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "551130000000", phone_number_id: channel },
            ...value,
          },
        },
      ],
    },
  ],
});

/** Mensagens de clientes para um número do negócio. */
export const inboundWebhook = (channel: string, ...messages: Inbound[]) =>
  envelopeOf(channel, {
    contacts: messages.map(({ phone, userId, name = "Bia" }) => ({
      profile: { name },
      wa_id: phone,
      user_id: userId,
    })),
    messages: messages.map(
      ({ phone, userId, id = `wamid.${randomUUID()}`, text = "Oi", at = new Date(), content }) => ({
        from: phone,
        from_user_id: userId,
        id,
        timestamp: inSeconds(at),
        ...(content ?? { type: "text", text: { body: text } }),
      }),
    ),
  });

interface Status {
  id: string;
  status: string;
  key?: string;
  at?: Date;
  code?: number;
}

/** Avisos sobre mensagens que o negócio mandou. */
export const statusWebhook = (channel: string, ...statuses: Status[]) =>
  envelopeOf(channel, {
    statuses: statuses.map(({ id, status, key, at = new Date(), code }) => ({
      id,
      status,
      timestamp: inSeconds(at),
      recipient_id: "5511987654321",
      biz_opaque_callback_data: key,
      ...(code !== undefined && {
        errors: [{ code, title: "Falhou", error_data: { details: "para +5511987654321" } }],
      }),
    })),
  });
