import { parseWhole } from "@/lib/parse";

// O que veio de um formulário. O que não é número segue como nulo: quem explica é o servidor.

export const textOf = (form: FormData, name: string): string => String(form.get(name) ?? "");

export const wholeOf = (form: FormData, name: string): number | null =>
  parseWhole(textOf(form, name));

export const UNIT_SUFFIX = "-unidade";

/** O que um `DurationField` guardou, em minutos. */
export function durationOf(form: FormData, name: string): number | null {
  const amount = wholeOf(form, name);
  return amount === null ? null : amount * Number(textOf(form, name + UNIT_SUFFIX));
}
