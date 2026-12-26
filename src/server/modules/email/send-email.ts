import { getEnv } from "@/server/platform/config/env";
import { AppError } from "@/server/platform/errors";
import { getLogger } from "@/server/platform/logging/logger";
import { fakeEmailProvider } from "./fake-provider";
import type { EmailProvider, OutboundEmail } from "./provider";

const SEND_LIMIT_MS = 10_000;

export class EmailUnavailableError extends AppError {
  constructor(options?: ErrorOptions) {
    super(
      "email_unavailable",
      503,
      "Não conseguimos enviar e-mails agora. Tente de novo mais tarde.",
      options,
    );
  }
}

/** Nulo enquanto ninguém configurar um. */
function emailProvider(): EmailProvider | null {
  switch (getEnv().EMAIL_PROVIDER) {
    case "off":
      return null;
    case "fake":
      return fakeEmailProvider;
  }
}

/** Para recusar antes de gravar o que dependeria de um e-mail que não vai sair. */
export function requireEmail(): void {
  if (!emailProvider()) throw new EmailUnavailableError();
}

/**
 * Lança se o e-mail não sair. Não passa pelo outbox: o link vale como senha e não pode ficar
 * gravado em lugar nenhum. Quem falhou pede de novo.
 */
export async function sendEmail(email: OutboundEmail): Promise<void> {
  const provider = emailProvider();
  if (!provider) throw new EmailUnavailableError();
  const { kind } = email.content;
  await provider.send(email, AbortSignal.timeout(SEND_LIMIT_MS)).catch((error: unknown) => {
    throw new EmailUnavailableError({ cause: error });
  });
  getLogger().info({ provider: provider.name, kind }, "e-mail enviado");
}
