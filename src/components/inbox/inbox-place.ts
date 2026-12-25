import type { Route } from "next";
import type {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
} from "@/generated/prisma/enums";
import { SITUATION_SLUGS } from "./labels";

/** O que está na tela de atendimentos. Fica no endereço: recarregar não perde nada. */
export interface InboxPlace {
  status?: ConversationStatus;
  category?: ConversationCategory;
  priority?: ConversationPriority;
  /** Quantas páginas da lista estão abertas. */
  pages?: number;
  conversationId?: string;
}

export function inboxLink({
  status,
  category,
  priority,
  pages = 1,
  conversationId,
}: InboxPlace): Route {
  const query = new URLSearchParams({
    ...(status && { situacao: SITUATION_SLUGS[status] }),
    ...(category && { categoria: category }),
    ...(priority && { prioridade: priority }),
    ...(pages > 1 && { paginas: String(pages) }),
    ...(conversationId && { conversa: conversationId }),
  }).toString();
  return `/painel/atendimentos${query && `?${query}`}` as Route;
}
