// Dia e hora em São Paulo, sem nada do AgendaIA: quem confere não pode usar a conta de quem é
// conferido. O horário de verão acabou em 2019, então o fuso é sempre o mesmo.

import { DAY, HOUR, MINUTE } from "./timeline.ts";

const OFFSET = -3 * HOUR;

export interface Local {
  /** AAAA-MM-DD. */
  date: string;
  /** Minutos desde a meia-noite. */
  minute: number;
  /** Zero é domingo. */
  weekday: number;
}

export function localOf(instant: number): Local {
  const shifted = instant + OFFSET;
  const day = Math.floor(shifted / DAY);
  return {
    date: dateOfDay(day),
    minute: Math.floor((shifted - day * DAY) / MINUTE),
    // 1º de janeiro de 1970 foi uma quinta-feira.
    weekday: (((day + 4) % 7) + 7) % 7,
  };
}

/** Minuto 1440 é a meia-noite do dia seguinte. */
export const instantOf = (date: string, minute: number): number =>
  dayOf(date) * DAY - OFFSET + minute * MINUTE;

export const addDays = (date: string, days: number): string => dateOfDay(dayOf(date) + days);

export const daysBetween = (from: string, to: string): number => dayOf(to) - dayOf(from);

/** Todos os dias de `from` até `to`, contando os dois. */
export const datesFrom = (from: string, to: string): string[] =>
  Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, index) =>
    addDays(from, index),
  );

export const clockOf = (minute: number): string =>
  [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");

/** "24/12", como o robô escreve. */
export const shortDate = (date: string): string => date.slice(5).split("-").reverse().join("/");

// Dias corridos desde 1970 e o contrário, pelo algoritmo de Howard Hinnant.
function dayOf(date: string): number {
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}

function dateOfDay(days: number): string {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const dayOfEra = z - era * 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  );
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shifted = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * shifted + 2) / 5) + 1;
  const month = shifted < 10 ? shifted + 3 : shifted - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}
