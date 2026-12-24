import type { MessagingProviderKind } from "@/generated/prisma/enums";
import type { TenantDb } from "@/server/platform/db";
import { AppError } from "@/server/platform/errors";
import { getLogger } from "@/server/platform/logging/logger";
import { fakeProvider } from "./fake-provider";
import type { Contact, MessageContent, MessagingProvider } from "./provider";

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
  provider: MessagingProviderKind;
  to: Contact;
}

/** Uma mensagem pronta para sair. */
export interface Draft extends Destination {
  content: MessageContent;
}

/** Nulo se o negócio não tem canal ligado ou se não há como falar com o cliente. */
export async function findDestination(
  db: TenantDb,
  tenantId: string,
  { phone, whatsappUserId }: Contact,
): Promise<Destination | null> {
  if (!phone && !whatsappUserId) return null;
  const channel = await db.messagingChannel.findFirst({
    where: { tenantId, active: true },
    orderBy: { createdAt: "asc" },
    select: { provider: true },
  });
  return channel && { provider: channel.provider, to: { phone, whatsappUserId } };
}

export type ProviderFor = (kind: MessagingProviderKind) => MessagingProvider;

/** O adapter da Meta chega na Fase 3. */
export const providerFor: ProviderFor = (kind) => {
  if (kind !== "fake") throw new MessagingUnavailableError();
  return fakeProvider;
};

/** Ninguém respondeu a tempo: não se sabe se a mensagem saiu. */
export const isTimeout = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "TimeoutError";

const expiryOf = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason as Error));
  });

/** Lança se a mensagem não sair. Repetir com a mesma chave não a entrega duas vezes. */
export async function sendMessage(
  { provider: kind, to, content }: Draft,
  idempotencyKey: string,
  resolveProvider: ProviderFor = providerFor,
): Promise<void> {
  const signal = AbortSignal.timeout(SEND_LIMIT_MS);
  // Se o provedor não desistir, desistimos dele: cinco envios presos parariam o worker. O
  // prazo entra depois do envio: se este falhar na hora, não sobra rejeição sem dono.
  await Promise.race([
    resolveProvider(kind).send({ to, idempotencyKey, content }, signal),
    expiryOf(signal),
  ]);
  // Sem o ID que o provedor devolveu: o da Meta traz o telefone do cliente, codificado.
  getLogger().info({ provider: kind, kind: content.kind, idempotencyKey }, "mensagem enviada");
}
