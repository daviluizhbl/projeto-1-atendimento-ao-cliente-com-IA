import type { MessagingProviderKind } from "@/generated/prisma/enums";
import { getEnv } from "@/server/platform/config/env";
import type { TenantDb } from "@/server/platform/db";
import { AppError } from "@/server/platform/errors";
import { getLogger } from "@/server/platform/logging/logger";
import { giveBack, takePlace } from "./daily-limit";
import { fakeProvider } from "./fake-provider";
import type { Contact, MessageContent, MessagingProvider } from "./provider";
import { createCloudProvider } from "./whatsapp/cloud-provider";

const SEND_LIMIT_MS = 10_000;

export class MessagingUnavailableError extends AppError {
  constructor(options?: ErrorOptions) {
    super(
      "messaging_unavailable",
      503,
      "Não conseguimos enviar a mensagem agora. Tente de novo em alguns minutos.",
      options,
    );
  }
}

/** Por onde e para quem mandar. */
export interface Destination {
  channelId: string;
  provider: MessagingProviderKind;
  /** O número do negócio, como o provedor o conhece. */
  from: string;
  to: Contact;
}

/** Uma mensagem pronta para sair. */
export interface Draft extends Destination {
  content: MessageContent;
}

/**
 * Nulo se o negócio não tem canal ligado ou se não há como falar com o cliente. Uma resposta
 * sai pelo canal da conversa (`channelId`); o resto, pelo primeiro do negócio.
 */
export async function findDestination(
  db: TenantDb,
  tenantId: string,
  { phone, whatsappUserId }: Contact,
  channelId?: string,
): Promise<Destination | null> {
  if (!phone && !whatsappUserId) return null;
  const channel = await db.messagingChannel.findFirst({
    where: { tenantId, id: channelId, active: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, provider: true, externalId: true },
  });
  if (!channel) return null;
  const { id, provider, externalId } = channel;
  return { channelId: id, provider, from: externalId, to: { phone, whatsappUserId } };
}

export type ProviderFor = (kind: MessagingProviderKind) => MessagingProvider;

export const providerFor: ProviderFor = (kind) => {
  if (kind === "fake") return fakeProvider;
  const { WHATSAPP_ACCESS_TOKEN: accessToken, WHATSAPP_API_VERSION: version } = getEnv();
  if (!accessToken) throw new MessagingUnavailableError();
  return createCloudProvider({ accessToken, version });
};

/** Ninguém respondeu a tempo: não se sabe se a mensagem saiu. */
export const isTimeout = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "TimeoutError";

const expiryOf = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason as Error));
  });

interface Sending {
  tenantId: string;
  /** Igual em toda tentativa da mesma mensagem. */
  idempotencyKey: string;
  /** De onde ela sai, se for da fila. */
  eventId?: string;
  now: Date;
  resolveProvider?: ProviderFor;
}

/**
 * Por aqui sai toda mensagem, porque é aqui que a paga conta no teto do dia. Lança se ela não
 * sair. Devolve o ID que o provedor lhe deu.
 */
export async function sendMessage(
  draft: Draft,
  { tenantId, idempotencyKey, eventId, now, resolveProvider }: Sending,
): Promise<{ externalId: string | null }> {
  const place = await takePlace(tenantId, draft.content, now, eventId);
  try {
    return await handOver(draft, idempotencyKey, resolveProvider);
  } catch (error) {
    // O que não saiu não foi cobrado. Sem resposta a tempo, pode ter saído: esse conta.
    if (place && !isTimeout(error)) await giveBack(place);
    throw error;
  }
}

/** A entrega ao provedor, com prazo. */
export async function handOver(
  { provider: kind, from, to, content }: Draft,
  idempotencyKey: string,
  resolveProvider: ProviderFor = providerFor,
): Promise<{ externalId: string | null }> {
  const signal = AbortSignal.timeout(SEND_LIMIT_MS);
  // Se o provedor não desistir, desistimos dele: uns poucos envios presos parariam o worker.
  // O prazo entra depois do envio: se este falhar na hora, não sobra rejeição sem dono.
  const receipt = await Promise.race([
    resolveProvider(kind).send({ from, to, idempotencyKey, content }, signal),
    expiryOf(signal),
  ]);
  // Sem o ID que o provedor devolveu: o da Meta traz o telefone do cliente, codificado.
  getLogger().info({ provider: kind, kind: content.kind, idempotencyKey }, "mensagem enviada");
  return receipt;
}
