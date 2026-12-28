/** O número digitado em português ("1.200", "59,90", "R$ 60"), ou nulo se não der para entender. */
export function numberFrom(typed: string): number | null {
  const text = typed.replace(/r\$|%|\s/gi, "");
  // Ponto seguido de três algarismos separa milhar; sozinho com um ou dois, é decimal.
  const thousands = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text);
  const plain = thousands ? text.replaceAll(".", "") : text;
  return /^\d+([.,]\d+)?$/.test(plain) ? Number(plain.replace(",", ".")) : null;
}

const wholes = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const shorts = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const cents = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const reais = new Intl.NumberFormat("pt-BR", {
  ...{ style: "currency", currency: "BRL" },
  maximumFractionDigits: 0,
});

/** O sinal de menos de verdade, que não some ao lado do cifrão. E nunca "menos zero". */
const signed = (text: string): string =>
  (/[1-9]/.test(text) ? text : text.replace("-", "")).replace("-", "−");

export const whole = (value: number): string => signed(wholes.format(value));
/** Com uma casa, se houver. */
export const short = (value: number): string => signed(shorts.format(value));
export const percent = (share: number): string => `${short(share * 100)}%`;
export const count = (n: number, one: string, many: string): string =>
  `${whole(n)} ${n === 1 ? one : many}`;

const hasCents = (value: number): boolean => Math.round(value * 100) % 100 !== 0;

/** Dinheiro para ler de relance: abaixo de R$ 10 os centavos contam, acima não. */
export const money = (value: number): string =>
  signed((Math.abs(value) < 10 && hasCents(value) ? cents : reais).format(value));
/** Dinheiro com todos os centavos, quando há. */
export const exact = (value: number): string =>
  signed((hasCents(value) ? cents : reais).format(value));
