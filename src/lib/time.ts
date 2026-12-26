import { TZDate } from "@date-fns/tz";
import { addDays, startOfDay } from "date-fns";

/** Faixa semiaberta: inclui `start`, não inclui `end`. */
export interface InstantRange {
  start: Date;
  end: Date;
}

/**
 * O dia local que contém `instant`, em instantes UTC. Não é sempre 24 h: no dia em que o
 * horário de verão começa ou termina tem 23 h ou 25 h.
 */
export function localDayRange(instant: Date, timezone: string): InstantRange {
  const start = startOfDay(new TZDate(instant, timezone));
  // startOfDay de novo: onde o horário de verão começa à meia-noite, o dia abre à 01:00, e
  // somar um dia a isso cairia à 01:00 do dia seguinte.
  return { start: toInstant(start), end: toInstant(startOfDay(addDays(start, 1))) };
}

/** Do começo da data local `from` ao fim da data local `to`. */
export const localDatesRange = (from: string, to: string, timezone: string): InstantRange => ({
  start: instantAt(from, 0, timezone),
  end: instantAt(to, 24 * 60, timezone),
});

const DAY_MS = 24 * 60 * 60_000;

/** Datas são texto AAAA-MM-DD: a conta de calendário é feita em UTC, onde todo dia tem 24 h. */
const utcMidnight = (date: string): number => Date.parse(`${date}T00:00:00Z`);

export const addDaysToDate = (date: string, days: number): string =>
  new Date(utcMidnight(date) + days * DAY_MS).toISOString().slice(0, 10);

/** 0 = domingo ... 6 = sábado. */
export const weekdayOf = (date: string): number => new Date(utcMidnight(date)).getUTCDay();

/** Quantos dias de calendário separam as duas datas. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((utcMidnight(to) - utcMidnight(from)) / DAY_MS);

/** Todas as datas de `from` a `to`, incluindo as duas. */
export const datesBetween = (from: string, to: string): string[] =>
  Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, index) =>
    addDaysToDate(from, index),
  );

/** Data local no formato AAAA-MM-DD. */
export function localDate(instant: Date, timezone: string): string {
  const local = new TZDate(instant, timezone);
  return [
    local.getFullYear(),
    String(local.getMonth() + 1).padStart(2, "0"),
    String(local.getDate()).padStart(2, "0"),
  ].join("-");
}

/** O instante escrito na hora local, com a diferença para UTC: 2027-03-01T09:00:00.000-03:00. */
export const localIso = (instant: Date, timezone: string): string =>
  new TZDate(instant, timezone).toISOString();

/** Instante em que o relógio local marca `minuteOfDay` (540 = 09:00) no dia AAAA-MM-DD. */
export function instantAt(date: string, minuteOfDay: number, timezone: string): Date {
  const midnight = new TZDate(`${date}T00:00:00Z`, "UTC");
  return toInstant(
    new TZDate(
      midnight.getFullYear(),
      midnight.getMonth(),
      midnight.getDate(),
      Math.floor(minuteOfDay / 60),
      minuteOfDay % 60,
      timezone,
    ),
  );
}

// TZDate se comporta como Date, mas imprime e compara no próprio fuso. Fora daqui só
// circulam instantes comuns.
const toInstant = (date: Date): Date => new Date(date.getTime());

/** O que o relógio local marca, em minutos desde a meia-noite. */
export function minuteOfDay(instant: Date, timezone: string): number {
  const local = new TZDate(instant, timezone);
  return local.getHours() * 60 + local.getMinutes();
}
