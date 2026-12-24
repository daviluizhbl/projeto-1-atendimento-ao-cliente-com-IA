import type { MessagingProviderKind } from "@/generated/prisma/enums";

/** O maior texto que o WhatsApp aceita em uma mensagem. */
export const MAX_TEXT = 4_096;

/** Um dos dois basta: quem usa nome de usuário no WhatsApp pode não ter telefone. */
export interface Contact {
  phone: string | null;
  whatsappUserId: string | null;
}

export interface AppointmentInfo {
  businessName: string;
  timezone: string;
  serviceName: string;
  professionalName: string;
  startsAt: Date;
}

export type AppointmentChangeKind = "booked" | "rescheduled" | "cancelled";

/** O que o negócio manda sem o cliente ter perguntado. */
export type NoticeContent =
  | ({ kind: "appointment_reminder"; asksForConfirmation: boolean } & AppointmentInfo)
  | ({ kind: "waitlist_offer"; expiresAt: Date; priceCents: number } & AppointmentInfo)
  | ({ kind: "appointment_notice"; change: AppointmentChangeKind } & AppointmentInfo);

/**
 * O que dizer. Fora de uma conversa aberta a Meta só aceita modelos aprovados, então o que
 * parte do negócio vai em dados, e quem escreve a frase é o provedor (ver wording.ts).
 */
export type MessageContent =
  | NoticeContent
  /** Resposta dentro de uma conversa, com o texto já pronto. */
  | { kind: "text"; text: string }
  | { kind: "verification_code"; businessName: string; code: string };

export interface OutboundMessage {
  /** O número do negócio, como o provedor o conhece. */
  from: string;
  to: Contact;
  /** Igual em toda tentativa da mesma mensagem. */
  idempotencyKey: string;
  content: MessageContent;
}

/** O que um cliente mandou. */
export interface InboundMessage {
  externalId: string;
  from: Contact;
  /** O nome que a pessoa usa no WhatsApp. */
  profileName: string | null;
  sentAt: Date;
  /** O `externalId` da mensagem que a pessoa citou ao responder. */
  quotedId: string | null;
  /** O que não é texto chega como marcador: "[áudio]" ou "[imagem] a legenda". */
  text: string;
}

/** O que houve com uma mensagem que mandamos. */
export interface DeliveryUpdate {
  externalId: string;
  /** A chave que mandamos junto com a mensagem. */
  idempotencyKey: string | null;
  status: "sent" | "delivered" | "read" | "failed";
  at: Date;
  /** Por que não foi entregue. Só com `failed`. */
  code: string | null;
  /** Não há como entregar nada a esta pessoa. */
  unreachable: boolean;
}

/** Quem leva a mensagem até o cliente. */
export interface MessagingProvider {
  readonly name: MessagingProviderKind;
  /**
   * Precisa desistir quando `signal` abortar. Sem `externalId`, a mensagem foi aceita, mas o
   * provedor não disse com que ID.
   */
  send(message: OutboundMessage, signal: AbortSignal): Promise<{ externalId: string | null }>;
}

/**
 * - `temporary`: pode dar certo daqui a pouco, sozinho ou depois que alguém consertar a conta;
 * - `refused`: esta mensagem não sai, por mais que se insista;
 * - `unreachable`: não há como entregar nada a esta pessoa.
 */
export type DeliveryProblem = "temporary" | "refused" | "unreachable";

/** O provedor não aceitou. Só o código: a mensagem dele pode citar o telefone. */
export class DeliveryError extends Error {
  override readonly name = "DeliveryError";

  constructor(
    readonly code: string,
    readonly problem: DeliveryProblem,
  ) {
    super(`O provedor não aceitou a mensagem (${code}).`);
  }
}
