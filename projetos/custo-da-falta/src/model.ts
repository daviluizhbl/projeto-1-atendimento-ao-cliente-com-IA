// A conta da falta. Funções puras: recebem o que a pessoa contou e devolvem dinheiro, com a
// margem que o acaso dá.

export interface Business {
  /** Horários marcados nas últimas quatro semanas. */
  booked: number;
  /** Quantos faltaram sem avisar. */
  missed: number;
  /** Quantas dessas faltas foram preenchidas na hora com outro cliente. */
  filled: number;
  /** Preço médio de um atendimento, em reais. */
  price: number;
  /** Que parte do preço não se gasta quando o cliente falta (comissão, produto), de 0 a 1. */
  saved: number;
}

export interface Range {
  low: number;
  high: number;
}

/** De quatro semanas para um mês, e para um ano. */
export const MONTH = 365.25 / 12 / 28;
export const YEAR = 365.25 / 28;

/** O que sobra de um atendimento feito, e se perde na falta. */
export const marginOf = ({ price, saved }: Business): number => price * (1 - saved);

/** As faltas que viraram cadeira vazia. */
export const emptyOf = ({ missed, filled }: Business): number => Math.max(0, missed - filled);

/** Quanto as faltas levam em quatro semanas. */
export const lossOf = (business: Business): number => emptyOf(business) * marginOf(business);

// ─── O acaso ────────────────────────────────────────────────────────────────

/** Logaritmo da função gama (Lanczos), para somar probabilidades sem estourar. */
export function logGamma(x: number): number {
  const COEFFICIENTS = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const y = x - 1;
  const sum = COEFFICIENTS.reduce(
    (total, coefficient, index) => total + coefficient / (y + index + 1),
    0.99999999999980993,
  );
  const t = y + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(sum);
}

const logBeta = (a: number, b: number): number => logGamma(a) + logGamma(b) - logGamma(a + b);

/**
 * A chance de cada número de faltas no próximo período, sem nada ter mudado: a posição 3 é a de
 * haver três. Conta os dois acasos: o de quem vai faltar e o de a sua contagem ter sido de um mês
 * bom ou ruim (beta-binomial, com a priori de Jeffreys).
 */
export function missedChances({ booked, missed }: Business): number[] {
  const [a, b] = [missed + 0.5, booked - missed + 0.5];
  return Array.from({ length: booked + 1 }, (_, count) => {
    const ways = logGamma(booked + 1) - logGamma(count + 1) - logGamma(booked - count + 1);
    return Math.exp(ways + logBeta(count + a, booked - count + b) - logBeta(a, b));
  });
}

/** Entre quais números ficam as faltas do próximo período, em `coverage` das vezes. */
export function missedRange(business: Business, coverage = 0.8): Range {
  const tail = (1 - coverage) / 2;
  const { booked } = business;
  const chances = missedChances(business);
  let [below, low] = [0, -1];
  for (let count = 0; count <= booked; count += 1) {
    below += chances[count] ?? 0;
    if (low === -1 && below > tail) low = count;
    if (below >= 1 - tail) return { low: Math.max(low, 0), high: count };
  }
  return { low: Math.max(low, 0), high: booked };
}

/** A mesma faixa em dinheiro, se a mesma parte das faltas for preenchida. */
export function lossRange(business: Business, coverage = 0.8): Range {
  const { low, high } = missedRange(business, coverage);
  const each = marginOf(business) * emptyShare(business);
  return { low: low * each, high: high * each };
}

// ─── O lembrete ─────────────────────────────────────────────────────────────

/** Quanto do que se perde volta, se as faltas caírem de `cut.low` a `cut.high`. */
export function recovered(business: Business, cut: Range): Range {
  const loss = lossOf(business);
  return { low: loss * cut.low, high: loss * cut.high };
}

/** A parte das faltas que vira cadeira vazia. Sem falta nenhuma, supõe que nenhuma se preenche. */
const emptyShare = (business: Business): number =>
  business.missed > 0 ? emptyOf(business) / business.missed : 1;

/** De cada quantos marcados precisa faltar um para o lembrete se pagar. Nulo se nunca se paga. */
export function worthwhileFrom(business: Business, cut: number, reminder: number): number | null {
  // Evitar uma falta que seria preenchida não devolve nada.
  const gain = marginOf(business) * emptyShare(business) * cut;
  return gain > 0 && reminder < gain ? gain / reminder : null;
}

// ─── Dá para notar? ─────────────────────────────────────────────────────────

/** A curva normal acumulada (Abramowitz e Stegun 7.1.26, erro abaixo de 1,5e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
  const series =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const tail = 0.5 * series * Math.exp(-(z * z) / 2);
  return z > 0 ? 1 - tail : tail;
}

const Z_95 = 1.959964;
const Z_80 = 0.841621;

/**
 * A chance de a diferença aparecer com clareza, comparando `periods` períodos de quatro semanas
 * antes e o mesmo tanto depois. É o poder de um teste de duas proporções, com 95% de confiança.
 */
export function chanceToNotice(business: Business, cut: number, periods: number): number {
  const { booked, missed } = business;
  if (booked <= 0 || missed <= 0 || cut <= 0) return 0;
  const [before, after] = [missed / booked, (missed / booked) * (1 - cut)];
  const spread = Math.sqrt(before * (1 - before) + after * (1 - after));
  if (spread === 0) return 1;
  return normalCdf(((before - after) * Math.sqrt(booked * periods)) / spread - Z_95);
}

/** Quantos períodos de quatro semanas, antes e depois, para ter 80% de chance de notar. */
export function periodsToNotice({ booked, missed }: Business, cut: number): number | null {
  if (booked <= 0 || missed <= 0 || cut <= 0) return null;
  const [before, after] = [missed / booked, (missed / booked) * (1 - cut)];
  const spread = before * (1 - before) + after * (1 - after);
  return ((Z_95 + Z_80) ** 2 * spread) / (before - after) ** 2 / booked;
}
