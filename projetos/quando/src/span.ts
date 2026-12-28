import type { Day, Weekday } from "./calendar.ts";

/** De um dia a outro, os dois contando. Sem fim, `to` é nulo. */
export interface Span {
  from: Day;
  to: Day | null;
}

/** Uma faixa e, nela, só alguns dias da semana. */
export interface Days extends Span {
  weekdays: readonly Weekday[] | null;
}

export const oneDay = (day: Day): Span => ({ from: day, to: day });

export const isOneDay = ({ from, to }: Span): boolean => from === to;

/** Nulo se não têm nenhum dia em comum. */
export function overlap(a: Span, b: Span): Span | null {
  const from = Math.max(a.from, b.from);
  const to = a.to === null ? b.to : b.to === null ? a.to : Math.min(a.to, b.to);
  return to !== null && from > to ? null : { from, to };
}
