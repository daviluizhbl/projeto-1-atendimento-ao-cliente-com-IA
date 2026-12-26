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

/** O cookie é um só para todas as abas: em outra, a pessoa trocou de negócio ou de conta. */
export class SessionChangedError extends AppError {
  constructor() {
    super(
      "session_changed",
      412,
      "Em outra aba, você trocou de negócio ou entrou com outra conta. Recarregue esta página.",
    );
  }
}

/** Um erro só para link inventado, vencido, já usado ou cancelado. */
export class InvalidInviteError extends AppError {
  constructor() {
    super(
      "invalid_invite",
      410,
      "Este convite venceu, foi cancelado ou já foi usado. Peça outro a quem convidou você.",
    );
  }
}

export class InvalidResetError extends AppError {
  constructor() {
    super("invalid_reset", 410, "Este link venceu ou já foi usado. Peça outro.");
  }
}

/** Ninguém se tranca para fora sem querer, nem deixa o negócio sem quem decida. */
export class OwnAccessError extends AppError {
  constructor() {
    super(
      "own_access",
      409,
      "Você não pode mudar o próprio papel nem desativar o próprio acesso. Peça a outra pessoa.",
    );
  }
}

export class LastOwnerError extends AppError {
  constructor() {
    super("last_owner", 409, "O negócio precisa de pelo menos um dono ativo.");
  }
}
