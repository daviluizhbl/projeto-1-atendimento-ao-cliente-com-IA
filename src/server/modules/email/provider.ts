/**
 * O que dizer. Vai em dados, e quem escreve o e-mail é o provedor. O link carrega um segredo:
 * nunca vai para log, auditoria ou fila.
 */
export type EmailContent =
  | { kind: "team_invite"; businessName: string; url: string }
  | { kind: "password_reset"; url: string };

export interface OutboundEmail {
  to: string;
  content: EmailContent;
}

/** Quem leva o e-mail até a caixa de entrada da pessoa. */
export interface EmailProvider {
  readonly name: string;
  /** Lança se não der para enviar. Precisa desistir quando `signal` abortar. */
  send(email: OutboundEmail, signal: AbortSignal): Promise<void>;
}
