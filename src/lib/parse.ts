// O que a pessoa digita, para o formato em que o sistema guarda.

/** "70", "70,5" ou "R$ 1.070,00" em centavos. Nulo se não for um valor. */
export function parsePrice(text: string): number | null {
  const typed = text.replace(/R\$|\s/g, "");
  // Sem vírgula, o ponto com duas casas é decimal: "70.50" é o que muitos teclados oferecem.
  const isPlain = /^\d+([.,]\d{1,2})?$/.test(typed);
  const isGrouped = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(typed);
  if (!isPlain && !isGrouped) return null;
  const amount = isPlain ? typed.replace(",", ".") : typed.replaceAll(".", "").replace(",", ".");
  return Math.round(Number(amount) * 100);
}

/** O contrário, para preencher o campo: 7050 vira "70,50". */
export const editablePrice = (cents: number): string =>
  `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;

/** "09:30", como o campo de hora do navegador entrega, em minutos desde a meia-noite. */
export function parseMinute(text: string): number | null {
  const [, hours, minutes] = /^([01]\d|2[0-3]):([0-5]\d)/.exec(text) ?? [];
  return hours && minutes ? Number(hours) * 60 + Number(minutes) : null;
}

/** Um intervalo do dia. O fim à meia-noite é o do próprio dia: 24:00, e não 00:00. */
export function parseInterval(
  start: string,
  end: string,
): { startMinute: number; endMinute: number } | null {
  const [startMinute, endMinute] = [parseMinute(start), parseMinute(end)];
  if (startMinute === null || endMinute === null) return null;
  return { startMinute, endMinute: endMinute === 0 ? 24 * 60 : endMinute };
}

/** Número inteiro digitado em um campo. Nulo para vazio ou quebrado. */
export const parseWhole = (text: string): number | null =>
  /^\d+$/.test(text.trim()) ? Number(text) : null;
