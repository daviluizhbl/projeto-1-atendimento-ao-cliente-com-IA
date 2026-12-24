import { AppError } from "@/server/platform/errors";

export class PhoneVerificationRequiredError extends AppError {
  constructor() {
    super("phone_verification_required", 401, "Confirme seu telefone para continuar.");
  }
}

/** Um erro só para código errado, vencido, gasto ou de outra pessoa: não ajuda quem adivinha. */
export class InvalidCodeError extends AppError {
  constructor() {
    super("invalid_code", 422, "Código incorreto ou vencido. Confira ou peça outro.");
  }
}
