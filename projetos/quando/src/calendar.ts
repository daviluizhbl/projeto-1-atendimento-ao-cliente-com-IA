// Contas de calendário com números inteiros, sem `Date`: não há fuso nem horário de verão no
// caminho para trocar o dia sem ninguém ver.

/** AAAA-MM-DD. */
export type IsoDate = string;
/** HH:MM. */
export type ClockTime = string;
/** Dias desde 01/01/1970. */
export type Day = number;
/** Minutos desde a meia-noite. */
export type Minute = number;
/** 0 é domingo, 6 é sábado. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const LAST_MINUTE: Minute = 23 * 60 + 59;

const isLeap = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export const daysInMonth = (year: number, month: number): number =>
  month === 2 ? (isLeap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

/** Nulo se a data não existe, como 31/02. */
export function dayFrom(year: number, month: number, dayOfMonth: number): Day | null {
  if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > daysInMonth(year, month)) {
    return null;
  }
  // "days_from_civil", de Howard Hinnant: contando o ano a partir de março, o dia bissexto fica
  // no fim, e a conta não precisa de tabela.
  const shiftedYear = month <= 2 ? year - 1 : year;
  const era = Math.floor(shiftedYear / 400);
  const yearOfEra = shiftedYear - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + dayOfMonth - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}

export interface Civil {
  year: number;
  month: number;
  dayOfMonth: number;
}

export function civilOf(day: Day): Civil {
  const shifted = day + 719_468;
  const era = Math.floor(shifted / 146_097);
  const dayOfEra = shifted - era * 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1_460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  );
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shiftedMonth = Math.floor((5 * dayOfYear + 2) / 153);
  const month = shiftedMonth < 10 ? shiftedMonth + 3 : shiftedMonth - 9;
  return {
    year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0),
    month,
    dayOfMonth: dayOfYear - Math.floor((153 * shiftedMonth + 2) / 5) + 1,
  };
}

export const weekdayOf = (day: Day): Weekday => ((((day + 4) % 7) + 7) % 7) as Weekday;

/** A segunda-feira da semana. "Semana que vem" começa nela, e o fim de semana fecha a atual. */
export const mondayOf = (day: Day): Day => day - ((weekdayOf(day) + 6) % 7);

/** A primeira vez que o dia da semana acontece depois de `day`, sem contar o próprio. */
export const nextWeekday = (weekday: Weekday, day: Day): Day =>
  day + ((weekday - weekdayOf(day) + 7) % 7 || 7);

/** O mês que vem `count` meses depois. Mês é de 1 a 12. */
export function shiftMonth(
  year: number,
  month: number,
  count: number,
): [year: number, month: number] {
  const index = year * 12 + (month - 1) + count;
  return [Math.floor(index / 12), (index % 12) + 1];
}

/** O primeiro e o último dia do mês. */
export function monthBounds(year: number, month: number): [from: Day, to: Day] {
  const first = mustExist(dayFrom(year, month, 1));
  return [first, first + daysInMonth(year, month) - 1];
}

/** Domingo de Páscoa, pelo algoritmo de Meeus, Jones e Butcher. */
export function easterOf(year: number): Day {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return mustExist(dayFrom(year, month, ((h + l - 7 * m + 114) % 31) + 1));
}

const pad = (value: number, size = 2): string => String(value).padStart(size, "0");

export function isoOf(day: Day): IsoDate {
  const { year, month, dayOfMonth } = civilOf(day);
  return `${pad(year, 4)}-${pad(month)}-${pad(dayOfMonth)}`;
}

export function parseIso(date: IsoDate): Day {
  const [, year, month, dayOfMonth] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) ?? [];
  const day = dayFrom(Number(year), Number(month), Number(dayOfMonth));
  if (day === null || Number.isNaN(day)) throw new RangeError(`Data inválida: "${date}"`);
  return day;
}

export const clockOf = (minute: Minute): ClockTime =>
  `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

export function parseClock(time: ClockTime): Minute {
  const [, hour, minute] = /^(\d{2}):(\d{2})$/.exec(time) ?? [];
  const value = Number(hour) * 60 + Number(minute);
  if (Number.isNaN(value) || Number(hour) > 23 || Number(minute) > 59) {
    throw new RangeError(`Hora inválida: "${time}"`);
  }
  return value;
}

/** Para contas que não têm como dar em uma data inexistente. */
export function mustExist(day: Day | null): Day {
  if (day === null) throw new Error("Conta de calendário deu em uma data que não existe.");
  return day;
}
