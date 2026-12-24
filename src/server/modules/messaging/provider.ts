import type { MessagingProviderKind } from "@/generated/prisma/enums";

/** Um dos dois basta: quem usa nome de usuário no WhatsApp pode não ter telefone. */
export interface Contact {
  phone: string | null;
  whatsappUserId: string | null;
}

interface AppointmentInfo {
  businessName: string;
  timezone: string;
  serviceName: string;
  professionalName: string;
  startsAt: Date;
}

/**
 * O que dizer, em dados e não em texto: quem escreve a frase é o provedor, porque fora de uma
 * conversa aberta a Meta só aceita modelos aprovados.
 */
export type MessageContent =
  | ({ kind: "appointment_reminder"; asksForConfirmation: boolean } & AppointmentInfo)
  | ({ kind: "waitlist_offer"; expiresAt: Date } & AppointmentInfo)
  | { kind: "verification_code"; businessName: string; code: string };

export interface OutboundMessage {
  to: Contact;
  /** Igual em toda tentativa da mesma mensagem: quem entrega descarta a repetição. */
  idempotencyKey: string;
  content: MessageContent;
}

/** Quem leva a mensagem até o cliente. */
export interface MessagingProvider {
  readonly name: MessagingProviderKind;
  /** Precisa desistir quando `signal` abortar. */
  send(message: OutboundMessage, signal: AbortSignal): Promise<{ externalId: string }>;
}
