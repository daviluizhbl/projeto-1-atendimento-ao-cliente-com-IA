import { z } from "zod";
import { ConversationStatus } from "@/generated/prisma/enums";
import { MAX_TEXT } from "@/server/modules/messaging/provider";

// O que as rotas da caixa de entrada aceitam.

const id = z.uuid("Identificador inválido.");

export const inboxQuery = z.strictObject({
  /** Ausente: todas as abertas. */
  status: z.enum(ConversationStatus, "Situação inválida.").optional(),
  /** A última da página anterior. */
  after: id.optional(),
});

export const historyQuery = z.strictObject({
  /** A mais antiga que já se tem. */
  before: id.optional(),
});

/** A última mensagem do cliente que a pessoa tinha na tela. */
export const seenBody = z.strictObject({ lastReceivedId: id.nullable() });

export const replyBody = z.strictObject({
  text: z
    .string("Escreva a mensagem.")
    .trim()
    .min(1, "Escreva a mensagem.")
    .max(MAX_TEXT, `Use até ${MAX_TEXT} caracteres.`)
    .regex(/^[\P{Cc}\t\n\r]*$/u, "Há um caractere que não é aceito."),
});
