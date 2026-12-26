import { AppError } from "@/server/platform/errors";

export class ConversationClosedError extends AppError {
  constructor() {
    super("conversation_closed", 409, "Esta conversa já foi encerrada.");
  }
}

/**
 * Encerrar ou devolver ao robô o que ninguém leu deixaria o cliente sem resposta. Responder sem
 * ler diria "sim" à pergunta anterior.
 */
export class UnseenMessageError extends AppError {
  constructor() {
    super("unseen_message", 409, "Chegou mensagem nova nesta conversa. Leia antes de continuar.");
  }
}

export class ReplyWindowClosedError extends AppError {
  constructor() {
    super(
      "reply_window_closed",
      409,
      "Faz mais de 24 horas que esta pessoa escreveu, e o WhatsApp não entrega resposta depois disso. Ligue para ela ou espere uma nova mensagem.",
    );
  }
}
