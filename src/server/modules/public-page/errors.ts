import { AppError } from "@/server/platform/errors";

export class PhoneVerificationRequiredError extends AppError {
  constructor() {
    super("phone_verification_required", 401, "Confirme seu telefone para continuar.");
  }
}

/** O negócio chegou ao teto de mensagens do dia: hoje, só falando com ele. */
export class NoMoreCodesError extends AppError {
  constructor(options?: ErrorOptions) {
    super(
      "no_more_codes",
      503,
      "Por hoje não conseguimos mandar mais códigos. Tente amanhã ou fale direto com o negócio.",
      options,
    );
  }
}

/** Um erro só para código errado, vencido, gasto ou de outra pessoa: não ajuda quem adivinha. */
export class InvalidCodeError extends AppError {
  constructor() {
    super("invalid_code", 422, "Código incorreto ou vencido. Confira ou peça outro.");
  }
}
