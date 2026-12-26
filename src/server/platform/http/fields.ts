import { z } from "zod";

// Os campos que se repetem nas rotas. Formato, só: se a coisa existe e quem pode mexer nela,
// quem decide são os módulos.

/** Antes ou depois disso é engano, e o Postgres e o JavaScript nem escrevem igual. */
const isPlausible = (date: string): boolean => "2000" <= date && date < "2100";

const written = (maxLength: number, isEmpty: string) =>
  z.string(isEmpty).trim().min(1, isEmpty).max(maxLength, `Use até ${maxLength} caracteres.`);

/** Uma linha: quebra ou caractere de controle estragaria a mensagem ao cliente. */
export const text = (maxLength: number, isEmpty = "Preencha este campo.") =>
  written(maxLength, isEmpty).regex(/^\P{Cc}*$/u, "Há um caractere que não é aceito.");

/** Texto com parágrafos. */
export const longText = (maxLength: number, isEmpty = "Preencha este campo.") =>
  written(maxLength, isEmpty).regex(/^[\P{Cc}\t\n\r]*$/u, "Há um caractere que não é aceito.");

/** Em branco no formulário é o mesmo que não ter. */
export const optional = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess((typed) => (typed === "" ? null : typed), schema.nullable());

export const id = z.uuid("Identificador inválido.");
export const idParams = z.object({ id });

/** Sem repetição: cada um conta uma vez. */
export const idList = (max: number) =>
  z
    .array(id)
    .max(max, "Itens demais.")
    .transform((ids) => [...new Set(ids)]);

/**
 * O que entra em uma lista e o que sai dela, em vez da lista inteira: duas telas ligando pessoas
 * ao mesmo serviço não desfazem uma a outra.
 */
export const listChanges = (max: number) =>
  z.strictObject({ add: idList(max), remove: idList(max) }).default({ add: [], remove: [] });

export const date = z.iso.date("Use o formato AAAA-MM-DD.").refine(isPlausible, "Data inválida.");

export const instant = z.iso
  .datetime({ offset: true, error: "Informe data, hora e fuso." })
  .refine(isPlausible, "Data inválida.")
  .transform((typed) => new Date(typed))
  .refine((value) => value.getTime() % 60_000 === 0, "Informe um horário em minuto inteiro.");

/** Número inteiro dentro de um limite, com o mesmo aviso para tudo o que estiver errado. */
export const whole = (min: number, max: number) => {
  const problem = `Use um número inteiro de ${min} a ${max}.`;
  return z.int(problem).min(min, problem).max(max, problem);
};
