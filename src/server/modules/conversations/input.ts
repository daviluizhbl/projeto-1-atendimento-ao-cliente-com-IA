import { z } from "zod";
import {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
} from "@/generated/prisma/enums";
import { MAX_TEXT } from "@/server/modules/messaging/provider";
import { id, longText } from "@/server/platform/http/fields";

// O que as rotas da caixa de entrada aceitam.

export const inboxQuery = z.strictObject({
  /** Ausente: todas as abertas. */
  status: z.enum(ConversationStatus, "Situação inválida.").optional(),
  category: z.enum(ConversationCategory, "Categoria inválida.").optional(),
  priority: z.enum(ConversationPriority, "Prioridade inválida.").optional(),
  /** A última da página anterior. */
  after: id.optional(),
});

export const historyQuery = z.strictObject({
  /** A mais antiga que já se tem. */
  before: id.optional(),
});

/** A última mensagem do cliente que a pessoa tinha na tela. */
export const seenBody = z.strictObject({ lastReceivedId: id.nullable() });

export const replyBody = seenBody.extend({ text: longText(MAX_TEXT, "Escreva a mensagem.") });
