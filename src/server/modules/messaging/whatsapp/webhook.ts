import { z } from "zod";
import { clip } from "@/lib/plain-text";
import { phoneSchema } from "@/server/modules/customers/phone";
import { MAX_TEXT, type DeliveryUpdate, type InboundMessage } from "../provider";
import { nameOf, problemOf } from "./error-codes";

// O que a Meta manda ao webhook. Ela acrescenta campos sem avisar: o que não se conhece é
// ignorado, e um item ilegível não derruba os outros do lote.

/** O que chegou para um dos números. */
export interface WebhookBatch {
  channelExternalId: string;
  messages: InboundMessage[];
  updates: DeliveryUpdate[];
}

const envelope = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({ changes: z.array(z.object({ field: z.string(), value: z.unknown() })) }),
  ),
});

const items = z.array(z.unknown()).default([]);
const change = z.object({
  metadata: z.object({ phone_number_id: z.string() }),
  contacts: items,
  messages: items,
  statuses: items,
});

/** Sem espaço nem caractere de controle, que o Postgres recusaria. */
const externalId = z.string().regex(/^[\x21-\x7e]{1,500}$/);
const timestamp = z
  .string()
  .regex(/^[0-9]{1,11}$/)
  .transform((seconds) => new Date(Number(seconds) * 1000));
/** Chega só com números, e às vezes sem o nono dígito. */
const phone = z
  .string()
  .transform((digits) => `+${digits.replace(/^\+/, "")}`)
  .pipe(phoneSchema)
  .optional()
  .catch(undefined);

const contact = z.object({
  wa_id: phone,
  user_id: z.string().optional(),
  profile: z.object({ name: z.string().optional() }).optional(),
});

const reply = z.object({ title: z.string() }).optional();
const media = z.object({ caption: z.string().optional() }).optional();
const message = z
  .object({
    id: externalId,
    timestamp,
    type: z.string(),
    from: phone,
    from_user_id: externalId.optional(),
    group_id: z.string().optional(),
    context: z.object({ id: externalId.optional() }).optional().catch(undefined),
    text: z.object({ body: z.string() }).optional(),
    button: z.object({ text: z.string() }).optional(),
    interactive: z.object({ button_reply: reply, list_reply: reply }).optional(),
    image: media,
    video: media,
    document: media,
    unsupported: z.object({ type: z.string().optional() }).optional(),
  })
  .refine(({ from, from_user_id }) => from ?? from_user_id, "sem remetente");
type RawMessage = z.infer<typeof message>;

const status = z.object({
  id: externalId,
  status: z.string(),
  timestamp,
  biz_opaque_callback_data: z.string().optional(),
  errors: z.array(z.object({ code: z.int() })).default([]),
});

/** `unreadable` conta os itens que vieram em um formato que não se conhece. */
export function readWebhook(body: unknown): { batches: WebhookBatch[]; unreadable: number } {
  let unreadable = 0;
  const read = <Data>(schema: z.ZodType<Data>, item: unknown): Data[] => {
    const result = schema.safeParse(item);
    if (!result.success) unreadable += 1;
    return result.success ? [result.data] : [];
  };

  const batches = read(envelope, body)
    .flatMap(({ entry }) => entry)
    .flatMap(({ changes }) => changes)
    .filter(({ field }) => field === "messages")
    .flatMap(({ value }) => read(change, value))
    .map(({ metadata, contacts, messages, statuses }) => {
      const profiles = contacts.flatMap((item) => read(contact, item));
      return {
        channelExternalId: metadata.phone_number_id,
        messages: messages
          .flatMap((item) => read(message, item))
          .filter(expectsAnswer)
          .map((item) => toInbound(item, profiles)),
        updates: statuses.flatMap((item) => read(status, item)).flatMap(toUpdate),
      };
    });
  return { batches, unreadable };
}

/** O que a Meta ainda não entrega vem como `unsupported`, e às vezes ela diz o que era. */
const kindOf = ({ type, unsupported }: RawMessage): string => unsupported?.type ?? type;

/** Reagir, apagar e fixar não são falar, e aviso de sistema não é de ninguém. */
const NOT_SPEECH = ["reaction", "revoke", "pin", "keep_in_chat", "system"];

/** Conversa em grupo também fica de fora: a resposta iria para todos. */
const expectsAnswer = (item: RawMessage): boolean =>
  item.group_id === undefined && !NOT_SPEECH.includes(kindOf(item));

function toInbound(item: RawMessage, profiles: z.infer<typeof contact>[]): InboundMessage {
  const { from, from_user_id: userId } = item;
  const sender = profiles.find(
    ({ wa_id, user_id }) => (from && wa_id === from) || (userId && user_id === userId),
  );
  return {
    externalId: item.id,
    from: { phone: from ?? null, whatsappUserId: userId ?? null },
    profileName: clip(clean(sender?.profile?.name ?? ""), 120) || null,
    sentAt: item.timestamp,
    quotedId: item.context?.id ?? null,
    text: clip(clean(textOf(item)), MAX_TEXT),
  };
}

const MARKERS: Record<string, string> = {
  audio: "áudio",
  image: "imagem",
  video: "vídeo",
  document: "documento",
  sticker: "figurinha",
  location: "localização",
  contacts: "contato",
  edit: "mensagem editada",
};

function textOf(item: RawMessage): string {
  const { text, button, interactive } = item;
  const chosen = interactive?.button_reply ?? interactive?.list_reply;
  const caption = (item.image ?? item.video ?? item.document)?.caption ?? "";
  const marker = `[${MARKERS[kindOf(item)] ?? "mensagem"}] ${caption}`;
  return text?.body ?? button?.text ?? chosen?.title ?? marker;
}

/** Tira caractere de controle, que o Postgres não aceita. Quebra de linha fica. */
const clean = (text: string): string => text.replace(/[^\P{Cc}\n]/gu, " ").trim();

const DELIVERY = ["sent", "delivered", "read", "failed"] as const;

function toUpdate(item: z.infer<typeof status>): DeliveryUpdate[] {
  const known = DELIVERY.find((name) => name === item.status);
  if (!known) return [];
  const code = item.errors[0]?.code;
  return [
    {
      externalId: item.id,
      idempotencyKey: item.biz_opaque_callback_data ?? null,
      status: known,
      at: item.timestamp,
      code: known === "failed" ? nameOf(code) : null,
      unreachable: known === "failed" && problemOf(code) === "unreachable",
    },
  ];
}
