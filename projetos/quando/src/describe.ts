import { civilOf, isoOf, LAST_MINUTE, parseClock, parseIso, weekdayOf } from "./calendar.ts";
import type { Day, IsoDate, Minute, Weekday } from "./calendar.ts";
import type { Today } from "./days.ts";
import type { DaySpan, HourSpan, Option } from "./reading.ts";
import type { RawDoubt } from "./options.ts";

const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MONTHS = [
  ...["janeiro", "fevereiro", "março", "abril", "maio", "junho"],
  ...["julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
];

/** O dia 1 se lê "primeiro". */
const ordinal = (dayOfMonth: number): string => (dayOfMonth === 1 ? "1º" : String(dayOfMonth));

/** "Quinta, 4 de março". O ano só aparece quando não é o de hoje. */
function dayName(day: Day, thisYear: number): string {
  const { year, month, dayOfMonth } = civilOf(day);
  const ofYear = year === thisYear ? "" : ` de ${year}`;
  return `${WEEKDAYS[weekdayOf(day)]}, ${ordinal(dayOfMonth)} de ${MONTHS[month - 1]}${ofYear}`;
}

function shortDate(day: Day, thisYear: number): string {
  const { year, month, dayOfMonth } = civilOf(day);
  const ofYear = year === thisYear ? "" : ` de ${year}`;
  return `${ordinal(dayOfMonth)} de ${MONTHS[month - 1]}${ofYear}`;
}

const listed = (items: readonly string[]): string =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;

/** "Quinta, 4 de março" já tem vírgula: sem outra antes do "ou", as opções se misturam. */
const alternatives = (items: readonly string[]): string =>
  items.join(items.some((item) => item.includes(",")) ? ", ou " : " ou ");

function weekdaysName(weekdays: readonly Weekday[]): string {
  const isRun =
    weekdays.length > 2 &&
    weekdays.every((day, i) => i === 0 || day === ((weekdays[i - 1] ?? 0) + 1) % 7);
  const [first, last] = [weekdays[0] ?? 0, weekdays.at(-1) ?? 0];
  if (isRun) return `de ${WEEKDAYS[first]} a ${WEEKDAYS[last]}`;
  return listed(
    weekdays.map((day) => `${day === 0 || day === 6 ? "aos" : "às"} ${WEEKDAYS[day]}s`),
  );
}

function rangeName({ from, to }: DaySpan, today: Day): string {
  const { year } = civilOf(today);
  const start = parseIso(from);
  if (to === null) return start <= today ? "" : `a partir de ${shortDate(start, year)}`;
  const end = parseIso(to);
  if (start === today) return `até ${shortDate(end, year)}`;
  const [a, b] = [civilOf(start), civilOf(end)];
  const isSameMonth = a.year === b.year && a.month === b.month;
  const first = isSameMonth ? ordinal(a.dayOfMonth) : shortDate(start, year);
  return `de ${first} a ${shortDate(end, year)}`;
}

function daysName(days: DaySpan, today: Day): string {
  const { from, to, weekdays } = days;
  if (from === to) {
    const day = parseIso(from);
    if (day === today) return "hoje";
    return day === today + 1 ? "amanhã" : dayName(day, civilOf(today).year);
  }
  const range = rangeName(days, today);
  if (!weekdays) return range || "qualquer dia";
  return [weekdaysName(weekdays), range].filter(Boolean).join(", ");
}

/** "15h", "15h30". */
function hourName(minute: Minute): string {
  const [hour, rest] = [Math.floor(minute / 60), minute % 60];
  return `${hour}h${rest === 0 ? "" : String(rest).padStart(2, "0")}`;
}

/** "Às 15h", "à 1h". */
const withArticle = (minute: Minute, many: string, one: string): string =>
  `${Math.floor(minute / 60) === 1 ? one : many} ${hourName(minute)}`;

const PERIODS = new Map([
  ["00:00-23:59", "a qualquer hora"],
  ["00:00-05:59", "de madrugada"],
  ["06:00-11:59", "de manhã"],
  ["12:00-17:59", "à tarde"],
]);

function hoursName({ from, to, approximate }: HourSpan): string {
  const [start, end] = [parseClock(from), parseClock(to)];
  if (start === end) {
    if (approximate) return withArticle(start, "por volta das", "por volta da");
    return withArticle(start, "às", "à");
  }
  const period = PERIODS.get(`${from}-${to}`);
  if (period) return period;
  if (end === LAST_MINUTE) return withArticle(start, "a partir das", "a partir da");
  // "Antes das 10h" termina às 9h59.
  const isBefore = end % 60 === 59;
  if (start === 0) {
    return isBefore
      ? withArticle(end + 1, "antes das", "antes da")
      : withArticle(end, "até as", "até a");
  }
  return `entre ${hourName(start)} e ${hourName(isBefore ? end + 1 : end)}`;
}

/** A opção em palavras: "quinta, 4 de março, às 15h". */
export function describe(option: Option, { today }: { today: IsoDate }): string {
  const { day, hours } = option;
  return [day && daysName(day, parseIso(today)), hours && hoursName(hours)]
    .filter(Boolean)
    .join(", ");
}

/** "7h da manhã", para não perguntar "7h ou 19h?". */
function spokenHour(minute: Minute): string {
  const hour = Math.floor(minute / 60);
  const name = hourName(hour > 12 ? minute - 12 * 60 : minute);
  if (hour < 6) return `${name} da madrugada`;
  if (hour < 12) return `${name} da manhã`;
  return hour < 18 ? `${name} da tarde` : `${name} da noite`;
}

/** A pergunta que resolve a dúvida. */
export function questionAbout(doubt: RawDoubt, today: Today): string {
  const { kind, about, days, hours } = doubt;
  const again = about === "day" ? "Qual dia você quer?" : "Que horas você quer?";
  if (kind === "does_not_exist")
    return `Não encontrei ${about === "day" ? "essa data" : "essa hora"}. ${again}`;
  if (kind === "already_passed") {
    const [day, hour] = [days[0], hours[0]];
    if (hour) return `${hourName(hour.to)} já passou. ${again}`;
    return day ? `Essa data já passou. ${again}` : again;
  }
  if (about === "hours") {
    const names = hours.map(({ from, to }) => spokenHour(from === 0 ? to : from));
    return `É ${alternatives(names)}?`;
  }
  // A pergunta vai na ordem do calendário, seja qual for a leitura escolhida.
  const inOrder = days.toSorted((a, b) => a.from - b.from || (a.to ?? a.from) - (b.to ?? b.from));
  const names = inOrder.map((span) =>
    daysName(
      { from: isoOf(span.from), to: span.to === null ? null : isoOf(span.to), weekdays: null },
      today.day,
    ),
  );
  return `É ${alternatives(names)}?`;
}
