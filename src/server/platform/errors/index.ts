/**
 * Erro previsto pelo negócio. O código é estável (a interface decide por ele) e a
 * mensagem pode ir para a tela: em pt-BR e sem detalhe interno.
 */
export class AppError extends Error {
  override readonly name: string = "AppError";

  constructor(
    readonly code: string,
    readonly httpStatus: number,
    readonly publicMessage: string,
    options?: ErrorOptions,
  ) {
    super(publicMessage, options);
  }

  /** O que a resposta leva além do código e da mensagem. Também vai para a tela. */
  get details(): object {
    return {};
  }
}

export type FieldErrors = Record<string, string[] | undefined>;

export class ValidationError extends AppError {
  constructor(readonly fields: FieldErrors) {
    super("validation_failed", 422, "Confira os campos destacados.");
  }

  override get details() {
    return { fields: this.fields };
  }
}

/** Serve também para o que é de outro negócio ou de outro cliente: dizer que existe já vaza. */
export class NotFoundError extends AppError {
  constructor(publicMessage = "Não encontramos o que você procura.") {
    super("not_found", 404, publicMessage);
  }
}

export class MalformedBodyError extends AppError {
  constructor() {
    super("malformed_body", 400, "Não foi possível ler os dados enviados.");
  }
}

export class BodyTooLargeError extends AppError {
  constructor() {
    super("body_too_large", 413, "Os dados enviados passam do tamanho permitido.");
  }
}

export class UnauthenticatedError extends AppError {
  constructor() {
    super("unauthenticated", 401, "Sua sessão terminou. Entre novamente.");
  }
}

export class ForbiddenError extends AppError {
  constructor() {
    super("forbidden", 403, "Você não tem permissão para fazer isso.");
  }
}

export class ForeignOriginError extends AppError {
  constructor() {
    super("foreign_origin", 403, "Requisição recusada: ela veio de outro site.");
  }
}

export class OverloadedError extends AppError {
  constructor(options?: ErrorOptions) {
    super("overloaded", 503, "Muitos pedidos ao mesmo tempo. Tente de novo em instantes.", options);
  }
}

export class RateLimitedError extends AppError {
  constructor(readonly retryAfterSeconds: number) {
    super("rate_limited", 429, "Muitas tentativas. Aguarde alguns minutos e tente de novo.");
  }
}
