import { parseMinute } from "./parse";
import { FILLERS, plain } from "./plain-text";
import { addDaysToDate, weekdayOf } from "./time";

/** O dia e a hora que uma pessoa escreveu. */
export interface When {
  /** AAAA-MM-DD. */
  date?: string;
  /** HH:MM. */
  time?: string;
}

const WEEKDAYS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
/** Da primeira à última hora de cada parte do dia, como se fala. */
const PERIODS: Record<string, [first: number, last: number]> = {
  madrugada: [0, 6],
  manha: [1, 11],
  tarde: [12, 19],
  noite: [18, 23],
};
const PERIOD = Object.keys(PERIODS).join("|");
const MONTHS = [
  ...["janeiro", "fevereiro", "marco", "abril", "maio", "junho"],
  ...["julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
];

/** Um trecho da semana em que o negócio atende, em minutos desde a meia-noite. */
export interface OpenSpan {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/** O que ajuda a saber se "às 7" é da manhã ou da noite. */
export interface Clues {
  /** Os horários da lista que a pessoa tem na tela. */
  offered?: readonly string[];
  openHours?: readonly OpenSpan[];
  /** O dia de que já se falava, para quando a frase não diz nenhum. */
  date?: string;
  /** O que outro leitor entendeu: vale quando o resto não decide. */
  guess?: string;
}

interface Context extends Clues {
  today: string;
}

type Reader = (groups: Record<string, string | undefined>, context: Context) => string | null;

const DATES: [pattern: RegExp, read: Reader][] = [
  [/\bdepois de amanha\b/g, (_, { today }) => addDaysToDate(today, 2)],
  [/\bamanha\b/g, (_, { today }) => addDaysToDate(today, 1)],
  [/\b(?:hoje|hj)\b/g, (_, { today }) => today],
  [
    /\b(?:dia )?(?<day>\d{1,2})\/(?<month>\d{1,2})(?:\/(?<year>\d{4}|\d{2}))?\b/g,
    ({ day, month, year }, { today }) => yearlyDate(Number(day), Number(month), year, today),
  ],
  [
    new RegExp(`\\b(?:dia )?(?<day>\\d{1,2}) de (?<month>${MONTHS.join("|")})\\b`, "g"),
    ({ day, month }, { today }) =>
      yearlyDate(Number(day), MONTHS.indexOf(month ?? "") + 1, undefined, today),
  ],
  [/\bdia (?<day>\d{1,2})\b(?![:h])/g, ({ day }, { today }) => dayOfMonth(Number(day), today)],
  [
    // "Segunda via" e "quinta vez" contam, e não dizem dia.
    new RegExp(
      `\\b(?<weekday>${WEEKDAYS.join("|")})\\b(?: feira\\b)?(?! (?:via|vez|opcao|parcela|sessao)\\b)`,
      "g",
    ),
    ({ weekday }, { today }) => {
      // O mesmo dia da semana é o da outra semana: para o de agora se diz "hoje".
      const ahead = (WEEKDAYS.indexOf(weekday ?? "") - weekdayOf(today) + 7) % 7 || 7;
      return addDaysToDate(today, ahead);
    },
  ],
];

const TIMES: [pattern: RegExp, read: Reader][] = [
  [/\bmeio dia(?<half> e meia)?\b/g, ({ half }) => (half ? "12:30" : "12:00")],
  [
    new RegExp(
      [
        `\\b(?:(?:a|d[ae]|na|pela) (?<before>${PERIOD}) )?`,
        "(?<cue>as |pelas )?(?<hour>\\d{1,2})(?::(?<minutes>\\d{2}))?",
        "(?<mark> ?h(?:oras?|rs|s)?(?![a-z])(?: ?(?<after>\\d{2}))?)?(?<half> e meia\\b)?",
        `(?: (?:a|d[ae]) (?<period>${PERIOD})\\b)?(?![\\d/:])`,
      ].join(""),
      "g",
    ),
    ({ before, cue, hour, minutes, mark, after, half, period = before }, context) =>
      // Um número solto pode ser qualquer coisa.
      cue || minutes || mark || half || period !== before
        ? clock(Number(hour), half ? 30 : Number(minutes ?? after ?? 0), context, period)
        : null,
  ],
];

/**
 * O dia e a hora citados no meio de uma frase. Se ela cita mais de um ("de quinta para
 * sexta"), nenhum: quem chama pergunta. `rest` é o que sobra da frase sem eles.
 */
export function findWhen(text: string, today: string, clues: Clues = {}): When & { rest: string } {
  const context = { ...clues, today };
  const dates = extract(plain(text), DATES, context);
  const date = single("date", dates.found);
  const times = extract(dates.rest, TIMES, { ...context, ...date });
  return { ...date, ...single("time", times.found), rest: times.rest };
}

/** Todos os dias citados, mesmo que sejam mais de um. */
export const findDates = (text: string, today: string): ReadonlySet<string> =>
  extract(plain(text), DATES, { today }).found;

/** O dia e a hora de uma resposta que não diz mais nada. "Não posso sexta" é nulo. */
export function readWhen(text: string, today: string, clues?: Clues): When | null {
  const { rest, ...when } = findWhen(text, today, clues);
  const saysMore = rest.split(" ").some((word) => word !== "" && !FILLERS.has(word));
  return saysMore || (!when.date && !when.time) ? null : when;
}

/** "15" quando se perguntou a hora. */
export const readBareHour = (text: string, clues: Clues = {}): string | null => {
  const [, hour] = /^(\d{1,2})$/.exec(plain(text)) ?? [];
  return hour ? clock(Number(hour), 0, clues) : null;
};

/** "25" quando se perguntou o dia. */
export const readBareDay = (text: string, today: string): string | null => {
  const [, day] = /^(\d{1,2})$/.exec(plain(text)) ?? [];
  return day ? dayOfMonth(Number(day), today) : null;
};

function extract(text: string, rules: typeof DATES, context: Context) {
  const found = new Set<string>();
  let rest = text;
  for (const [pattern, read] of rules) {
    rest = rest.replace(pattern, (match: string, ...details: unknown[]) => {
      const value = read(details.at(-1) as Record<string, string | undefined>, context);
      if (value === null) return match;
      found.add(value);
      return " ";
    });
  }
  return { found, rest: rest.replace(/\s+/g, " ").trim() };
}

const single = (name: keyof When, found: ReadonlySet<string>): When => {
  const [value] = found;
  return found.size === 1 ? { [name]: value } : {};
};

const DAY_MINUTES = 24 * 60;
/** Mais longe que isto de quando se atende, é outra hora do dia. */
const NEAR_MINUTES = 120;

const isNear = (minute: number, others: readonly number[]): boolean =>
  others.some((other) => {
    const apart = Math.abs(minute - other);
    // Da meia-noite à 1h passa uma hora só.
    return Math.min(apart, DAY_MINUTES - apart) <= NEAR_MINUTES;
  });

/**
 * A hora escrita, na metade do dia em que a pessoa deve estar pensando. Decide a primeira pista
 * que só serve para uma das duas.
 */
function clock(hour: number, minutes: number, clues: Clues, period?: string): string | null {
  if (hour > 23 || minutes > 59) return null;
  const [first, last] = PERIODS[period ?? ""] ?? [0, 23];
  // "8" pode ser 08:00 ou 20:00.
  const halves = (hour > 0 && hour < 12 ? [hour, hour + 12] : [hour])
    .filter((each) => first <= each && each <= last)
    .map((each) => each * 60 + minutes);
  const [told] = rulesFrom(clues)
    .map((fits) => halves.filter(fits))
    .filter(({ length }) => length === 1);
  // Sem pista, "às 3" é da tarde, e "às 8", da manhã.
  const [minute] = told ?? (hour < 7 ? halves.reverse() : halves);
  return minute === undefined ? null : timeOf(minute);
}

/** Da pista mais forte à mais fraca. */
function rulesFrom({
  offered = [],
  openHours = [],
  date,
  guess,
}: Clues): ((minute: number) => boolean)[] {
  const listed = offered.map(parseMinute).filter((minute) => minute !== null);
  const open = openHours.filter(({ weekday }) => !date || weekday === weekdayOf(date));
  const isOpen = (minute: number) =>
    open.some(({ startMinute, endMinute }) => startMinute <= minute && minute < endMinute);
  const edges = open.flatMap(({ startMinute, endMinute }) => [startMinute, endMinute]);
  return [
    (minute) => listed.includes(minute),
    // Com 06:00 e 18:00 na lista, "às 6" é a que está escrita assim.
    (minute) => listed.includes(minute) && minute < DAY_MINUTES / 2,
    isOpen,
    (minute) => isNear(minute, listed),
    (minute) => isOpen(minute) || isNear(minute, edges),
    (minute) => timeOf(minute) === guess,
  ];
}

/** 540 é "09:00". */
const timeOf = (minute: number): string =>
  [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");

/** A data existe? 31/02 não. */
function toDate(year: number, month: number, day: number): string | null {
  const date = [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
  const instant = new Date(`${date}T00:00:00Z`);
  const exists = !Number.isNaN(instant.getTime()) && instant.toISOString().startsWith(date);
  return exists ? date : null;
}

/** Sem o ano, é a próxima vez que esse dia acontece. */
function yearlyDate(
  day: number,
  month: number,
  year: string | undefined,
  today: string,
): string | null {
  if (year) return toDate(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
  const thisYear = Number(today.slice(0, 4));
  const date = toDate(thisYear, month, day);
  return date !== null && date < today ? toDate(thisYear + 1, month, day) : date;
}

/** "Dia 5" é o próximo dia 5, deste mês ou do seguinte que o tiver. */
function dayOfMonth(day: number, today: string): string | null {
  const [year = 0, month = 0] = today.split("-").map(Number);
  for (let ahead = 0; ahead < 12; ahead += 1) {
    const index = month - 1 + ahead;
    const date = toDate(year + Math.floor(index / 12), (index % 12) + 1, day);
    if (date !== null && date >= today) return date;
  }
  return null;
}
