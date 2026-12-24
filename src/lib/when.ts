import { plain } from "./plain-text";
import { addDaysToDate, weekdayOf } from "./time";

/** O dia e a hora que uma pessoa escreveu. */
export interface When {
  /** AAAA-MM-DD. */
  date?: string;
  /** HH:MM. */
  time?: string;
}

const WEEKDAYS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
const MONTHS = [
  ...["janeiro", "fevereiro", "marco", "abril", "maio", "junho"],
  ...["julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
];

type Reader = (groups: Record<string, string | undefined>, today: string) => string | null;

const DATES: [pattern: RegExp, read: Reader][] = [
  [/\bdepois de amanha\b/g, (_, today) => addDaysToDate(today, 2)],
  [/\bamanha\b/g, (_, today) => addDaysToDate(today, 1)],
  [/\bhoje\b/g, (_, today) => today],
  [
    /\b(?:dia )?(?<day>\d{1,2})\/(?<month>\d{1,2})(?:\/(?<year>\d{4}|\d{2}))?\b/g,
    ({ day, month, year }, today) => yearlyDate(Number(day), Number(month), year, today),
  ],
  [
    new RegExp(`\\b(?:dia )?(?<day>\\d{1,2}) de (?<month>${MONTHS.join("|")})\\b`, "g"),
    ({ day, month }, today) =>
      yearlyDate(Number(day), MONTHS.indexOf(month ?? "") + 1, undefined, today),
  ],
  [/\bdia (?<day>\d{1,2})\b(?![:h])/g, ({ day }, today) => dayOfMonth(Number(day), today)],
  [
    new RegExp(`\\b(?<weekday>${WEEKDAYS.join("|")})\\b(?: feira\\b)?`, "g"),
    ({ weekday }, today) => {
      // O mesmo dia da semana é o da outra semana: para o de agora se diz "hoje".
      const ahead = (WEEKDAYS.indexOf(weekday ?? "") - weekdayOf(today) + 7) % 7 || 7;
      return addDaysToDate(today, ahead);
    },
  ],
];

const TIMES: [pattern: RegExp, read: Reader][] = [
  [/\bmeio dia(?<half> e meia)?\b/g, ({ half }) => (half ? "12:30" : "12:00")],
  [
    /\b(?<cue>as |pelas )?(?<hour>\d{1,2})(?::(?<minutes>\d{2}))?(?<mark> ?h(?:oras?|rs|s)?(?![a-z]) ?(?<after>\d{2})?)?(?<half> e meia\b)?(?: d[ae] (?<period>manha|tarde|noite)\b)?(?![\d/:])/g,
    ({ cue, hour, minutes, mark, after, half, period }) =>
      // Um número solto pode ser qualquer coisa.
      cue || minutes || mark || half || period
        ? clock(Number(hour), half ? 30 : Number(minutes ?? after ?? 0), period)
        : null,
  ],
];

/**
 * O dia e a hora citados no meio de uma frase. Se ela cita mais de um ("de quinta para
 * sexta"), nenhum: quem chama pergunta. `rest` é o que sobra da frase sem eles.
 */
export function findWhen(text: string, today: string): When & { rest: string } {
  const dates = extract(plain(text), DATES, today);
  const times = extract(dates.rest, TIMES, today);
  return { ...single("date", dates.found), ...single("time", times.found), rest: times.rest };
}

/** O que acompanha um dia ou uma hora sem mudar o sentido. */
const FILLERS = new Set([
  ...["a", "as", "o", "de", "da", "do", "dia", "na", "no", "para", "pra", "em", "por", "favor"],
  ...["pode", "ser", "que", "vem", "proxima", "proximo", "essa", "esse", "nessa", "nesse"],
  ...["quero", "tem", "horario", "entao", "manha", "tarde", "noite"],
]);

/** O dia e a hora de uma resposta que não diz mais nada. "Não posso sexta" é nulo. */
export function readWhen(text: string, today: string): When | null {
  const { rest, ...when } = findWhen(text, today);
  const saysMore = rest.split(" ").some((word) => word !== "" && !FILLERS.has(word));
  return saysMore || (!when.date && !when.time) ? null : when;
}

/** "15" quando se perguntou a hora. */
export const readBareHour = (text: string): string | null => {
  const [, hour] = /^(\d{1,2})$/.exec(plain(text)) ?? [];
  return hour ? clock(Number(hour), 0) : null;
};

/** "25" quando se perguntou o dia. */
export const readBareDay = (text: string, today: string): string | null => {
  const [, day] = /^(\d{1,2})$/.exec(plain(text)) ?? [];
  return day ? dayOfMonth(Number(day), today) : null;
};

function extract(text: string, rules: typeof DATES, today: string) {
  const found = new Set<string>();
  let rest = text;
  for (const [pattern, read] of rules) {
    rest = rest.replace(pattern, (match: string, ...details: unknown[]) => {
      const value = read(details.at(-1) as Record<string, string | undefined>, today);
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

function clock(hour: number, minutes: number, period?: string): string | null {
  if (hour > 23 || minutes > 59) return null;
  const isAfternoon = period === "tarde" || period === "noite";
  // "Às 3" é da tarde: ninguém marca hora de madrugada.
  const isPm = hour < 12 && (isAfternoon || (!period && hour > 0 && hour < 7));
  return [isPm ? hour + 12 : hour, minutes].map((part) => String(part).padStart(2, "0")).join(":");
}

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
