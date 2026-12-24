import { AppError } from "@/server/platform/errors";

/** Não diz se o e-mail existe: isso revelaria quem é cliente do sistema. */
export class InvalidCredentialsError extends AppError {
  constructor() {
    super("invalid_credentials", 401, "E-mail ou senha incorretos.");
  }
}

export class AccessDisabledError extends AppError {
  constructor() {
    super(
      "access_disabled",
      403,
      "Seu acesso está desativado. Fale com o responsável pelo negócio.",
    );
  }
}
