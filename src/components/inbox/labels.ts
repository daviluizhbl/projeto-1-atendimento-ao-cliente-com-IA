import type {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
  MessageStatus,
} from "@/generated/prisma/enums";

export const CATEGORY_LABELS: Record<ConversationCategory, string> = {
  agendamento: "Agendamento",
  financeiro: "Financeiro",
  suporte: "Suporte",
  cancelamentos: "Cancelamento",
  reclamacoes: "Reclamação",
};

export const PRIORITY_LABELS: Record<ConversationPriority, string> = {
  alta: "Alta",
  media: "Média",
  baixa: "Baixa",
};

export const SITUATION_LABELS: Record<ConversationStatus, string> = {
  waiting_human: "Esperando a equipe",
  human: "Com a equipe",
  automated: "Com o robô",
  closed: "Encerrada",
};

/** Como cada situação aparece no endereço da página. */
export const SITUATION_SLUGS: Record<ConversationStatus, string> = {
  waiting_human: "esperando",
  human: "equipe",
  automated: "robo",
  closed: "encerradas",
};

/** O caminho de uma mensagem nossa até o cliente. A recebida não tem o que dizer. */
export const DELIVERY_LABELS: Partial<Record<MessageStatus, string>> = {
  queued: "Enviando",
  sent: "Enviada",
  delivered: "Entregue",
  read: "Lida",
  failed: "Não foi entregue",
};

/** Por que o robô parou e chamou alguém. As chaves são as de `handoff.ts`. */
export const HANDOFF_LABELS: Record<string, string> = {
  requested: "O cliente pediu para falar com uma pessoa.",
  sensitive: "O assunto precisa de uma pessoa, e não de resposta automática.",
  not_automated: "A automação está desligada para este tipo de assunto.",
  low_confidence: "O robô não teve certeza do que o cliente quer.",
  not_understood: "O robô perguntou de novo e ainda não entendeu.",
  invalid_output: "A IA respondeu fora do formato, e nada foi enviado.",
  too_many_replies: "O robô respondeu vezes demais em uma hora.",
  turn_failed: "O robô não conseguiu responder por causa de uma falha.",
  delivery_failed: "Uma resposta não chegou ao cliente.",
};
