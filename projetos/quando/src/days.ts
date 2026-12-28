import {
  civilOf,
  dayFrom,
  daysInMonth,
  mondayOf,
  monthBounds,
  mustExist,
  nextWeekday,
  shiftMonth,
  weekdayOf,
  type Day,
  type Weekday,
} from "./calendar.ts";
import { longest, rule, type Canon, type Found, type Groups } from "./canon.ts";
import { nationalHolidaysBetween, readHoliday } from "./holidays.ts";
import { isOneDay, oneDay, overlap, type Days, type Span } from "./span.ts";
import { MONTHS, SOME_MONTH } from "./words.ts";

export type DayDoubt =
  | "which_week"
  | "which_weekday"
  | "today_or_next_week"
  | "weekday_mismatch"
  | "fortnight"
  | "already_passed";

/** O que foi dito de um dia. Cada pedaço estreita os outros: "sexta" com "da semana que vem". */
export interface Said {
  weekdays?: readonly Weekday[];
  /** "Essa sexta", "sexta que vem", "a outra sexta", "toda sexta". */
  which?: "this" | "next" | "after" | "every";
  dayOfMonth?: number;
  month?: number;
  year?: number;
  /** Uma faixa que já se sabe: "amanhã", "semana que vem", "até sexta". */
  span?: Span;
  /** A outra faixa que pode ser, quando há dúvida dentro dela. */
  instead?: { span: Span; doubt: DayDoubt };
}

export type DayAtom =
  | { kind: "day"; said: Said }
  /** "Semana passada", "faz dois meses": fala do que já foi. */
  | { kind: "past" }
  /** "31/02": foi dita, e não existe. */
  | { kind: "missing" };

export interface Today {
  day: Day;
  year: number;
  month: number;
}

export function todayOf(day: Day): Today {
  const { year, month } = civilOf(day);
  return { day, year, month };
}

const said = (value: Said): DayAtom => ({ kind: "day", said: value });

// ─── As palavras ────────────────────────────────────────────────────────────

const WEEKDAYS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
const WEEKDAY = `(?:${WEEKDAYS.join("|")})`;
const weekdayNamed = (name: string | undefined): Weekday =>
  WEEKDAYS.indexOf((name ?? "").replace(/s$/, "")) as Weekday;

const MONTH = `(?:${MONTHS.join("|")})`;
const DAY_NUMBER = "(?:\\d{1,2}|1o)";

/** "Do mês", "do mês que vem", "de março de 2027": o mês de que se fala. */
const OF_MONTH = `(?:(?<next>mes que vem|mes seguinte|proximo mes)|(?<current>(?:(?:ess|est)e )?mes)|(?<name>${MONTH})(?: (?:de |do )?(?<year>20\\d{2}))?)`;

/** O mês em que `isOver` ainda diz que não acabou: "começo de março", dito no dia 20, é do outro ano. */
function monthOf(groups: Groups, today: Today, isOver: (year: number, month: number) => boolean) {
  const { next, name, year } = groups;
  if (next) return shiftMonth(today.year, today.month, 1);
  if (name) {
    const month = MONTHS.indexOf(name) + 1;
    if (year) return [Number(year), month] as const;
    return [isOver(today.year, month) ? today.year + 1 : today.year, month] as const;
  }
  const isPast = isOver(today.year, today.month);
  return isPast ? shiftMonth(today.year, today.month, 1) : ([today.year, today.month] as const);
}

const inMonth = (year: number, month: number, from: number, to: number): Span => {
  const [first, last] = monthBounds(year, month);
  return { from: first + from - 1, to: Math.min(first + to - 1, last) };
};

type Reader = (canon: Canon, index: number, today: Today) => Found<DayAtom> | null;

/** Uma expressão e o que ela diz. Nulo desiste da leitura. */
const reading = (
  source: string,
  value: (groups: Groups, today: Today) => DayAtom | null,
): Reader => {
  const pattern = rule(source);
  return (canon, index, today) => {
    const found = canon.read(pattern, index);
    const atom = found && value(found.value, today);
    return atom && { value: atom, next: found.next };
  };
};

// ─── Dias soltos ────────────────────────────────────────────────────────────

const inDays =
  (from: number, to = from) =>
  (_: Groups, { day }: Today) =>
    said({ span: { from: day + from, to: day + to } });

const COUNT = "(?<count>\\d{1,3}|uma|um)";
const countOf = ({ count }: Groups): number => (/^um/.test(count ?? "") ? 1 : Number(count));

/** "Daqui a duas semanas" é a semana inteira em que esse dia cai. */
const weekAround = (day: Day): Span => ({ from: mondayOf(day), to: mondayOf(day) + 6 });

function fromNow(groups: Groups, { day, year, month }: Today): Said {
  const count = countOf(groups);
  if (groups["days"]) {
    const span = oneDay(day + count);
    // "Quinze dias" são duas semanas, e "oito", uma: há quem conte 15 e quem conte 14.
    const other = count === 15 ? 14 : count === 8 ? 7 : null;
    if (other === null) return { span };
    return { span, instead: { span: oneDay(day + other), doubt: "fortnight" } };
  }
  if (groups["weeks"]) return { span: weekAround(day + 7 * count) };
  const [toYear, toMonth] = shiftMonth(year, month, count);
  const dayOfMonth = Math.min(civilOf(day).dayOfMonth, daysInMonth(toYear, toMonth));
  return { span: weekAround(mustExist(dayFrom(toYear, toMonth, dayOfMonth))) };
}

const LOOSE_DAYS: Reader[] = [
  reading("(?:ainda )?hoje(?: mesmo| ainda)?(?! em dia)", inDays(0)),
  // "Essa noite" é a de hoje.
  reading("(?:n|d)?(?:ess|est)a(?= (?:manha|tarde|noite|madrugada)(?: |$))", inDays(0)),
  reading("amanha(?: mesmo)?", inDays(1)),
  reading("amanha ou depois(?: de amanha)?", inDays(1, 2)),
  reading("depois(?: de)? amanha", inDays(2)),
  // "De hoje a oito" é de hoje a uma semana, e "a quinze", a duas.
  reading(
    `(?:de )?(?:(?<base>hoje|amanha)|(?<weekday>${WEEKDAY})(?: feira)?) a (?<count>8|15)(?: dias)?(?! (?:h|horas|:|e|da)(?: |$))`,
    ({ base, weekday, count }, { day }) => {
      const start =
        base === undefined
          ? nextWeekday(weekdayNamed(weekday), day)
          : day + (base === "hoje" ? 0 : 1);
      return said({ span: oneDay(start + (count === "8" ? 7 : 14)) });
    },
  ),
  reading(
    `(?:depois|apos)(?: de)?(?: uns| umas)? ${COUNT} (?:(?<days>dias?)|(?<weeks>semanas?)|(?:mes|meses))`,
    (groups, today) => {
      const start = fromNow(groups, today).span?.from ?? today.day;
      return said({ span: { from: start, to: null } });
    },
  ),
  reading(
    `(?:daqui(?: a| ha)?|dentro de|em)(?: uns| umas)? ${COUNT} (?:(?<days>dias?)|(?<weeks>semanas?)|(?:mes|meses))`,
    (groups, today) => said(fromNow(groups, today)),
  ),
  reading(
    "(?:em )?qualquer (?:um )?(?:dia|data)|(?:o )?dia tanto faz|tanto faz (?:o )?dia|todos os dias|todo dia(?! \\d)",
    (_, { day }) => said({ span: { from: day, to: null } }),
  ),
  reading("(?:n?os )?proximo dias|(?:por|n)(?: )?(?:esse|este)s dias", inDays(0, 7)),
  reading(`(?:n?os )?proximo ${COUNT} dias`, (groups, { day }) =>
    said({ span: { from: day, to: day + countOf(groups) } }),
  ),
];

// ─── Semanas ────────────────────────────────────────────────────────────────

/** De que dia a que dia da semana, contando da segunda. */
const PARTS_OF_WEEK: Record<string, [from: number, to: number]> = {
  comeco: [0, 1],
  meio: [1, 3],
  fim: [3, 5],
};

const untilToday = ({ from, to }: Span, { day }: Today): Span => ({
  from: Math.max(from, day),
  to,
});

function partOfWeek({ part = "", next }: Groups, today: Today): DayAtom {
  const [from, to] = PARTS_OF_WEEK[part] ?? [0, 6];
  const monday = mondayOf(today.day);
  const isLater = next !== undefined || monday + to < today.day;
  const start = monday + (isLater ? 7 : 0);
  return said({ span: untilToday({ from: start + from, to: start + to }, today) });
}

function weekend({ next, after }: Groups, { day }: Today): DayAtom {
  const saturday = mondayOf(day) + 5;
  const coming = { from: Math.max(saturday, day), to: saturday + 1 };
  const following = { from: saturday + 7, to: saturday + 8 };
  if (after || (next && day >= saturday - 1)) return said({ span: following });
  if (!next) return said({ span: coming });
  return said({ span: coming, instead: { span: following, doubt: "which_week" } });
}

/** "Mês que vem, mais para o fim": a parte dita depois. */
const PART_AFTER =
  "(?:, )?(?:(?:bem|mais|la) )?(?:n?o|para o) (?<part>comeco|meio|fim)(?! d(?:[aeo]|ess[ae]|est[ae]) )";

const NEXT_WEEK =
  "(?:semana (?:que vem|seguinte|proxima)|(?:proxima|outra) semana(?: que vem| agora)?)";

const WEEKS: Reader[] = [
  reading(
    "(?:ainda )?(?:n|d)?(?:ess|est)a (?:mesmo )?semana(?: ainda| mesmo| agora| toda| inteira)?",
    (_, { day }) => {
      // No domingo, "essa semana" já são os próximos dias.
      const sunday = mondayOf(day) + 6;
      return said({ span: { from: day, to: day === sunday ? day + 7 : sunday } });
    },
  ),
  reading(`${NEXT_WEEK}(?: toda| inteira)?`, (_, { day }) => said({ span: weekAround(day + 7) })),
  reading(
    `(?:(?<part>comeco|meio) d(?:a|e|essa|esta)|(?<end>fim) d(?:a|essa|esta)) (?:semana(?<next> que vem| seguinte)?|(?<other>proxima|outra) semana)`,
    ({ part, end, next, other }, today) =>
      partOfWeek({ part: part ?? end, next: next ?? other }, today),
  ),
  reading(`(?<next>${NEXT_WEEK}) ${PART_AFTER}`, partOfWeek),
  reading(`${NEXT_WEEK} (?:, )?(?:n?o |mais para o )?fim de semana`, (_, { day }) => {
    const saturday = mondayOf(day) + 12;
    return said({ span: { from: saturday, to: saturday + 1 } });
  }),
  reading(
    "(?:(?:(?:n|d)?(?:ess|est)e|(?<next>proximo)|(?<after>outro)|um) )?fim de semana(?:(?<later> que vem| proximo)| agora| todo| inteiro)?",
    ({ next, later, after }, today) => weekend({ next: next ?? later, after }, today),
  ),
  reading(
    "(?:tod[ao]s? (?:os )?|a?os |qualquer )?(?:fins de semana|finais de semana)|(?:todo|qualquer) fim de semana",
    () => said({ weekdays: [0, 6], which: "every" }),
  ),
  // "Dia 20 cai em que dia da semana?" pergunta, e não escolhe.
  (canon, index, today) =>
    /^(?:que|qual|quais)$/.test(canon.word(index - 1)) ? null : WORKDAYS(canon, index, today),
];

const WORKDAYS = reading(
  "(?:durante a|em) semana|dias? (?:de|da) semana|dias? ute(?:l|is)|dia util|dias uteis",
  () => said({ weekdays: [1, 2, 3, 4, 5], which: "every" }),
);

/** "Semana do dia 10", "semana do Natal". */
const WEEK_OF = rule("(?<weekend>fim de )?semana (?:d[eoa]|que tem)(?: o)?");

// ─── Meses ──────────────────────────────────────────────────────────────────

const PARTS_OF_MONTH: Record<string, [from: number, to: number]> = {
  comeco: [1, 10],
  meio: [11, 20],
  fim: [21, 31],
};

const partOfMonth = (groups: Groups, today: Today): DayAtom =>
  withinMonth(groups, today, () => PARTS_OF_MONTH[groups["part"] ?? ""] ?? [1, 31]);

const ORDINALS = ["1", "segund", "terceir", "quart", "quint"];

/** Primeiro é 1; último, −1; penúltimo, −2. */
function ordinalOf(word: string | undefined): number {
  if (word?.startsWith("ultim")) return -1;
  if (word?.startsWith("penultim")) return -2;
  return word?.startsWith("primeir") ? 1 : ORDINALS.indexOf((word ?? "").replace(/[ao]$/, "")) + 1;
}

/** `part` devolve do dia tal ao dia tal do mês. */
function withinMonth(
  groups: Groups,
  today: Today,
  part: (lastDay: number) => [from: number, to: number],
): DayAtom {
  const [year, month] = monthOf(groups, today, (inYear, inThe) => {
    const [, to] = part(daysInMonth(inYear, inThe));
    return (inMonth(inYear, inThe, 1, to).to ?? 0) < today.day;
  });
  const [from, to] = part(daysInMonth(year, month));
  return said({ span: untilToday(inMonth(year, month, from, to), today) });
}

function nthWeekday(groups: Groups, today: Today): DayAtom | null {
  const [nth, weekday] = [ordinalOf(groups["nth"]), weekdayNamed(groups["weekday"])];
  const dayIn = (year: number, month: number): Day | null => {
    const [first, last] = monthBounds(year, month);
    if (nth < 0) return nextWeekday(weekday, last + 7 * nth);
    const day = nextWeekday(weekday, first - 1) + 7 * (nth - 1);
    return day > last ? null : day;
  };
  const [year, month] = monthOf(groups, today, (inYear, inThe) => {
    const day = dayIn(inYear, inThe);
    return day === null || day < today.day;
  });
  const day = dayIn(year, month);
  return day === null ? { kind: "missing" } : said({ span: oneDay(day) });
}

const NTH = "(?<nth>1o|(?:primeir|segund|terceir|quart|quint|penultim|ultim)[ao])";

const MONTH_PARTS: Reader[] = [
  reading(`(?:mes de )?(?<name>${MONTH})(?: (?:de |do )?(?<year>20\\d{2}))?`, ({ name, year }) =>
    said({ month: MONTHS.indexOf(name ?? "") + 1, ...(year && { year: Number(year) }) }),
  ),
  reading("mes que vem|mes seguinte|(?:proximo|outro) mes", (_, today) => {
    const [year, month] = shiftMonth(today.year, today.month, 1);
    return said({ year, month });
  }),
  reading(
    "(?:ainda )?(?:n|d)?(?:ess|est)e (?:mesmo )?mes(?: ainda| mesmo)?|mes atual",
    (_, { year, month }) => said({ year, month }),
  ),
  reading("ano que vem|proximo ano", (_, { year }) => said({ year: year + 1 })),
  reading("(?:ainda )?(?:n|d)?(?:ess|est)e ano(?: ainda)?", (_, { year }) => said({ year })),
  reading(`(?<part>comeco|meio|fim) d(?:o|e|esse|este) ${OF_MONTH}`, partOfMonth),
  reading(`${OF_MONTH} ${PART_AFTER}`, partOfMonth),
  reading(`${NTH} quinzena(?: d(?:o|e|esse|este) ${OF_MONTH})?`, (groups, today) =>
    withinMonth(groups, today, () => (ordinalOf(groups["nth"]) === 1 ? [1, 15] : [16, 31])),
  ),
  reading(`${NTH} semana d(?:o|e|esse|este) ${OF_MONTH}`, (groups, today) =>
    withinMonth(groups, today, (last) => {
      const nth = ordinalOf(groups["nth"]);
      return nth < 0 ? [last + 7 * nth + 1, last + 7 * (nth + 1)] : [7 * nth - 6, 7 * nth];
    }),
  ),
  reading(`${NTH} (?<weekday>${WEEKDAY})(?: feira)? d(?:o|e|esse|este) ${OF_MONTH}`, nthWeekday),
];

// ─── Dias da semana ─────────────────────────────────────────────────────────

/** "Segunda vez" e "quinta sessão" contam; não são dias. */
const COUNTED = [
  ...["vez", "via", "opcao", "sessao", "parcela", "mao", "pessoa", "unidade", "dose", "etapa"],
  ...["consulta", "aplicacao", "tentativa", "mensagem", "chance", "filha", "loja", "cadeira"],
  ...["fase", "rodada", "chamada", "pergunta", "coisa", "camada", "linha", "serie", "parte"],
  ...["quinzena", "semana", "categoria", "colocada", "avaliacao", "cabine", "sala", "turma"],
];
/** "Segunda semana" conta. Em "segunda semana que vem", são o dia e a semana. */
const NOT_COUNTED = `(?! (?:${COUNTED.join("|")})(?! (?:que vem|seguinte|proxima)(?: |$))(?: |$))`;

const weekdaysBetween = (from: Weekday, to: Weekday): Weekday[] => {
  const count = (to - from + 7) % 7;
  return Array.from({ length: count + 1 }, (_, index) => ((from + index) % 7) as Weekday);
};

/** Em "sexta 12h", "sexta 12 e meia", "sexta 12 da tarde" e "sexta 10 para as 6", é a hora. */
const NOT_AN_HOUR =
  "(?! (?:h|horas|:|min|/|-|\\.|e (?:meia|[0-5][05]|5)|da (?:manha|tarde|noite|madrugada)|para (?:as|\\d{1,2}(?! (?:pessoas?|vagas?|horarios?|dias?)(?: |$))|meio dia|meia noite))(?: |$))";
const WITH_NUMBER = rule(
  `(?:n[ao] )?(?<weekday>${WEEKDAY})(?: feira)? (?<day>\\d{1,2})${NOT_AN_HOUR}`,
);

/** "Segunda 15 às 14h": sem "dia", o 15 só é o do mês se ele cai em uma segunda. */
const readWeekdayAndNumber: Reader = (canon, index, today) => {
  const found = canon.read(WITH_NUMBER, index);
  if (!found) return null;
  const [weekday, dayOfMonth] = [weekdayNamed(found.value["weekday"]), Number(found.value["day"])];
  const [date] = datesWith({}, dayOfMonth, today);
  if (date === undefined || weekdayOf(date) !== weekday) return null;
  return { value: said({ weekdays: [weekday], dayOfMonth }), next: found.next };
};

const WEEKDAY_NAMES: Reader[] = [
  // Há quem escreva "qta" para quarta e quem escreva para quinta.
  reading("qta(?: feira)?", (_, { day }) => {
    const [wednesday, thursday] = [oneDay(nextWeekday(3, day)), oneDay(nextWeekday(4, day))];
    return said({ span: wednesday, instead: { span: thursday, doubt: "which_weekday" } });
  }),
  reading(
    `(?:(?:(?<this>(?:ainda )?(?:n|d)?(?:ess|est)[ae](?: proxim[ao])?|agora(?: n[ao])?)|(?<next>proxim[ao])|(?<after>outr[ao])|(?<every>tod[ao]|cada|qualquer)) )?(?<weekday>${WEEKDAY})(?: feira)?${NOT_COUNTED}(?:(?<skips>(?: que vem)? (?:sem ser|que nao seja|menos) (?:n?ess[ae]|(?:a |o )?proxim[ao]|agora)(?: agora)?(?:(?: ,)? (?:[ao]|n[ao]) (?:outr[ao]|seguinte))?)|(?<later> que vem| proxim[ao]| seguinte)|(?<now> agora))?`,
    ({ weekday, this: isThis, now, next, later, after, skips, every }) => {
      const which =
        (every && "every") ??
        ((after ?? skips) && "after") ??
        ((isThis ?? now) && "this") ??
        ((next ?? later) && "next");
      return said({ weekdays: [weekdayNamed(weekday)], ...(which && { which }) });
    },
  ),
  // "Quinta sim, quinta não" é toda quinta, uma vez a cada duas.
  reading(
    `(?<weekday>${WEEKDAY})(?: feira)? sim (?:, |e )?(?:a )?(?:outra |\\k<weekday> )?nao`,
    ({ weekday }) => said({ weekdays: [weekdayNamed(weekday)], which: "every" }),
  ),
  reading(
    `(?:tod[ao]s? (?:[ao]s )?|[an]?[ao]s )?(?<weekday>${WEEKDAY}s)(?: feira)?`,
    ({ weekday }) => said({ weekdays: [weekdayNamed(weekday)], which: "every" }),
  ),
  reading(
    `(?:d[eao]s? )?(?<from>${WEEKDAY}s?)(?: feira)? (?:a|as|ao|aos|ate|ate a|ate o|-) (?<to>${WEEKDAY}s?)(?: feira)?|entre (?:a |o )?(?<after>${WEEKDAY})(?: feira)? e (?:a |o )?(?<before>${WEEKDAY})(?: feira)?`,
    ({ from, to, after, before }) =>
      said({
        weekdays: weekdaysBetween(weekdayNamed(from ?? after), weekdayNamed(to ?? before)),
        which: "every",
      }),
  ),
];

// ─── Datas ──────────────────────────────────────────────────────────────────

const numberOf = (text: string | undefined): number => Number.parseInt(text ?? "", 10);

const fullYear = (year: string | undefined): number | undefined =>
  year === undefined ? undefined : year.length === 2 ? 2000 + Number(year) : Number(year);

function dateSaid({ day, month, name, year: typedYear }: Groups): DayAtom {
  const dayOfMonth = numberOf(day);
  const year = fullYear(typedYear);
  const inThe = name ? MONTHS.indexOf(name) + 1 : month ? Number(month) : undefined;
  // Sem o ano, 29/02 vale: há um ano em que existe.
  const isReal =
    inThe === undefined
      ? dayOfMonth >= 1 && dayOfMonth <= 31
      : dayFrom(year ?? 2028, inThe, dayOfMonth) !== null;
  if (!isReal) return { kind: "missing" };
  return said({ dayOfMonth, ...(inThe && { month: inThe }), ...(year && { year }) });
}

/** "Atendem 24/7" e "nota 10/10" não são datas. */
function isRating(canon: Canon, index: number): boolean {
  const [previous, date] = [canon.word(index - 1), canon.slice(index, index + 3)];
  if (date === "24 / 7") return /^(?:atend|funciona|abert|abre)/.test(previous);
  return /^\d{1,2} \/ 10$/.test(date) && /^(?:nota|top|atendimento|servico)$/.test(previous);
}

const DATES: Reader[] = [
  (canon, index, today) => (isRating(canon, index) ? null : SLASHED(canon, index, today)),
  reading(
    "(?<day>\\d{1,2}) (?<mark>[.-]) (?<month>\\d{1,2}) \\k<mark> (?<year>\\d{4}|\\d{2})",
    dateSaid,
  ),
  reading("(?<year>\\d{4}) - (?<month>\\d{2}) - (?<day>\\d{2})", dateSaid),
  // "10-04": com o zero, é uma data. "Das 10-04", "9-12" e "10-14" são horas.
  (canon, index, today) =>
    /^(?:das|as|entre|\/|-)$/.test(canon.word(index - 1)) ? null : DASHED(canon, index, today),
  reading(
    `(?:dia )?(?<day>${DAY_NUMBER}) (?:de |do )?(?<name>${MONTH})(?: (?:de |do )?(?<year>20\\d{2}))?`,
    dateSaid,
  ),
  reading(`(?:dia )?${DAY_NUMBER} (?:/ |de |do )?${SOME_MONTH.replace("?", "\\?")}`, () => ({
    kind: "missing",
  })),
  reading(`dia (?<day>${DAY_NUMBER}) do (?:mes )?(?<month>\\d{1,2})`, dateSaid),
  // Em "daqui a 5 dias 14:15", o 14 é hora.
  (canon, index, today) =>
    canon.word(index) === "dias" && /^\d+$/.test(canon.word(index - 1))
      ? null
      : NUMBERED(canon, index, today),
];

const DASHED = reading(
  "(?:dia )?(?<day>\\d{1,2}) - (?<month>0[1-9])(?! (?:h|horas|:|-|/|e|da)(?: |$))",
  dateSaid,
);

const NUMBERED = reading(
  `dias? (?<day>${DAY_NUMBER})(?! (?:h|horas|: \\d{2})(?: |$))(?: agora| que vem| proximo)?`,
  dateSaid,
);

const SLASHED = reading(
  `(?:dia )?(?<day>${DAY_NUMBER}) / (?:(?<month>\\d{1,2})|(?<name>${MONTH}))(?: / (?<year>\\d{4}|\\d{2}))?`,
  dateSaid,
);

/** Só o número: vale depois de "dia 5 ou", ou quando perguntaram o dia. */
const BARE_NUMBER = reading(`(?:o |no )?(?<day>${DAY_NUMBER})(?! (?:h|horas|:)(?: |$))`, dateSaid);

/** "De 5 a 10 de março", "do dia 5 ao dia 10", "entre os dias 5 e 10". */
const DATE_RANGE = rule(
  `(?:(?:d[eo]s?|entre(?: os?)?) )?(?<hasDay>dias? )?(?<from>${DAY_NUMBER}) (?:(?:a|ao|ate|ate o|-)|(?<and>e))(?: (?:o )?dia)? (?<to>${DAY_NUMBER})(?! (?:h|horas|:|min|para|e meia|e \\d{1,2} da|d[ea] (?:manha|tarde|noite))(?: |$))(?: (?:de |do )?(?<name>${MONTH})| / (?<month>\\d{1,2}))?`,
);

const readDateRange: Reader = (canon, index, today) => {
  const found = canon.read(DATE_RANGE, index);
  if (!found) return null;
  const { hasDay, from, to, and, name, month } = found.value;
  // "Dias 5 e 6" são dois dias; "entre os dias 5 e 6", uma faixa.
  if (and && canon.word(index) !== "entre") return null;
  if (!hasDay && !name && !month) return null;
  const [first, second] = [dateSaid({ day: from }), dateSaid({ day: to, name, month })];
  if (first.kind !== "day" || second.kind !== "day") {
    return { value: { kind: "missing" }, next: found.next };
  }
  // "Do dia 28 ao dia 5" atravessa o mês: o fim é o primeiro dia 5 depois do 28.
  const crosses = numberOf(from) > numberOf(to);
  const base = crosses && !name && !month ? todayOf(firstOf(first.said, today).from) : today;
  const last = firstOf(second.said, base).from;
  const { year, month: endMonth } = civilOf(last);
  const [startYear, startMonth] = crosses ? shiftMonth(year, endMonth, -1) : [year, endMonth];
  const start = dayFrom(startYear, startMonth, numberOf(from));
  if (start === null) return { value: { kind: "missing" }, next: found.next };
  return {
    value: said({ span: untilToday({ from: start, to: last }, today) }),
    next: found.next,
  };
};

// ─── O que já passou ────────────────────────────────────────────────────────

const AGO = "(?:\\d{1,3}|um|uma|uns|umas|alguns|algumas|varios|varias|muitos|muitas|#)";
const UNITS = "(?:dias?|semanas?|mes|meses|anos?)";

const PAST: Reader[] = [
  reading("ontem|anteontem|antes de ontem", () => ({ kind: "past" })),
  reading(
    `(?:semana|mes|ano|fim de semana|dia|${WEEKDAY}(?: feira)?) (?:passad|retrasad)[ao]`,
    () => ({ kind: "past" }),
  ),
  reading(
    `ultim[ao] (?:vez|semana|visita|consulta|sessao|mes|ano|corte|fim de semana|${WEEKDAY}(?: feira)?)`,
    () => ({ kind: "past" }),
  ),
  reading(
    `(?:ha|faz|fazem|tem)(?: mais de| menos de| quase| uns| umas| ja)? ${AGO} ${UNITS}|${AGO} ${UNITS} atras`,
    () => ({ kind: "past" }),
  ),
];

// ─── Juntar os pedaços ──────────────────────────────────────────────────────

/**
 * O que os dois pedaços dizem juntos. Nulo se falam de dias diferentes: "quinta" e "sexta", ou
 * "amanhã" e "quinta" em uma lista. `isApposed`: um explica o outro ("amanhã, dia 5"), e então
 * não bater é engano de quem escreveu.
 */
export function merge(a: Said, b: Said, isApposed: boolean): Said | null {
  const collides = (["weekdays", "dayOfMonth", "month", "year"] as const).some(
    (field) => a[field] !== undefined && b[field] !== undefined && a[field] !== b[field],
  );
  if (collides) return null;
  const merged = { ...a, ...b };
  if (a.span && b.span) {
    const both = overlap(a.span, b.span);
    if (!both) return null;
    merged.span = both;
  }
  const isListed = !isApposed && merged.span && isOneDay(merged.span);
  if (isListed && !agrees(merged, merged.span?.from ?? 0)) return null;
  return merged;
}

/** Se o dia é o dia da semana e o dia do mês que disseram. */
function agrees({ weekdays, dayOfMonth, month }: Said, day: Day): boolean {
  const civil = civilOf(day);
  return (
    (weekdays?.includes(weekdayOf(day)) ?? true) &&
    (dayOfMonth ?? civil.dayOfMonth) === civil.dayOfMonth &&
    (month ?? civil.month) === civil.month
  );
}

const SIMPLE = [
  ...[...LOOSE_DAYS, ...WEEKS, ...MONTH_PARTS, ...WEEKDAY_NAMES, ...DATES, ...PAST],
  readDateRange,
];

export interface DayContext {
  today: Today;
  /** Acabaram de perguntar o dia: um número sozinho é um. */
  isAsked: boolean;
  /** Acabaram de perguntar a hora: em "quinta 11", o 11 é ela. */
  isTimeAsked?: boolean;
  /** O trecho lido logo antes é um dia do mês, e só há "ou", "e" ou vírgula no meio. */
  followsNumber: boolean;
}

function readSimple(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  const { today, isAsked, isTimeAsked, followsNumber } = context;
  const holiday = readHoliday(canon, index, { today: today.day, year: today.year });
  return longest([
    holiday && { value: said({ span: holiday.value }), next: holiday.next },
    ...SIMPLE.map((read) => read(canon, index, today)),
    isTimeAsked ? null : readWeekdayAndNumber(canon, index, today),
    isAsked || followsNumber ? BARE_NUMBER(canon, index, today) : null,
  ]);
}

function readWeekOf(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  const weekOf = canon.read(WEEK_OF, index);
  const day = weekOf && readSimple(canon, weekOf.next, { ...context, followsNumber: false });
  if (day?.value.kind !== "day" || day.value.said.weekdays) return null;
  const { from, to } = firstOf(day.value.said, context.today);
  const { next } = day;
  if (!weekOf?.value["weekend"]) return { value: said({ span: weekAround(from) }), next };
  // "Fim de semana do dia 20" é um só; "de abril", qualquer um do mês.
  const isLong = to === null || to - from >= 7;
  if (isLong) return { value: said({ span: { from, to }, weekdays: [0, 6] }), next };
  const saturday = mondayOf(from) + 5;
  return { value: said({ span: { from: saturday, to: saturday + 1 } }), next };
}

/** "Feriado de abril", "feriado da semana que vem". */
const HOLIDAY_OF = rule("(?:proximo )?feriado d[eoa]s?");

/** Sem um feriado nacional só, vale o período inteiro: o da cidade não está na lista. */
function readHolidayOf(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  const holiday = canon.read(HOLIDAY_OF, index);
  const period = holiday && readSimple(canon, holiday.next, { ...context, followsNumber: false });
  if (period?.value.kind !== "day") return null;
  const { from, to } = firstOf(period.value.said, context.today);
  const [day, another] = to === null ? [] : nationalHolidaysBetween(from, to);
  if (day === undefined || another !== undefined) return period;
  return { value: said({ span: oneDay(day) }), next: period.next };
}

const readPart = (canon: Canon, index: number, context: DayContext): Found<DayAtom> | null =>
  longest([
    readSimple(canon, index, context),
    readWeekOf(canon, index, context),
    readHolidayOf(canon, index, context),
  ]);

/** O que liga dois pedaços do mesmo dia: "quinta DA semana que vem", "sexta, dia 5". */
const JOIN = rule("(?:(?:,|\\(|-) )?(?:que e |ou seja |la )?(?:d[aeo]|n[ao]|em)|,|\\(|-");

function readPhrase(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  let phrase = readPart(canon, index, context);
  while (phrase?.value.kind === "day") {
    const current: Found<DayAtom> = phrase;
    const join = canon.read(JOIN, current.next);
    const more = [current.next, join?.next].map((next) => {
      const part = next === undefined ? null : readPart(canon, next, context);
      if (part?.value.kind !== "day" || current.value.kind !== "day") return null;
      const isApposed = canon.word(current.next) !== ",";
      const merged = merge(current.value.said, part.value.said, isApposed);
      return merged && { value: said(merged), next: part.next };
    });
    const longer: Found<DayAtom> | null = longest(more);
    if (!longer) return inPastWeek(canon, current, join) ?? phrase;
    phrase = longer;
  }
  return phrase;
}

/** "Terça da semana retrasada" já foi. */
function inPastWeek(
  canon: Canon,
  phrase: Found<DayAtom>,
  join: Found<Groups> | null,
): Found<DayAtom> | null {
  if (!join || !/^d[aeo]$/.test(canon.word(join.next - 1))) return null;
  const past = PAST_WEEK(canon, join.next);
  return past && past.next > phrase.next ? past : null;
}

const PAST_WEEK = (canon: Canon, index: number): Found<DayAtom> | null => {
  const found = canon.read(LAST_WEEK, index);
  return found && { value: { kind: "past" }, next: found.next };
};
const LAST_WEEK = rule("(?:semana|mes|ano) (?:passad|retrasad)[ao]");

// ─── Ao lado de outro dia ───────────────────────────────────────────────────

const BESIDE = `(?:n?[oa] )?(?:(?<eve>vespera)|(?:uns |umas )?${COUNT} dias? (?:(?<before>antes)|depois|apos)|dia (?:(?<previous>anterior)|seguinte))`;
/** "Um dia antes do feriado", "véspera de feriado". */
const BESIDE_THIS = rule(`${BESIDE} (?:d[eoa]s?|[ao]s?)`);
/** "A segunda depois da Páscoa", "na semana antes do Natal". */
const NEAREST_TO = rule(
  `(?:n?[ao] )?(?:(?<weekday>${WEEKDAY})(?: feira)?|(?:uma )?semana) (?:(?<before>antes)|depois|apos) d[eoa]s?(?! (?:amanha|hoje)(?: |$))`,
);
/** "Um dia antes", "no dia seguinte": conta a partir do dia que já se disse. */
const BESIDE_THAT = rule(`${BESIDE}(?! (?:d[eoa]s?|[ao]s?)(?: |$))`);

function daysAway(groups: Groups, value: Said, today: Today): DayAtom {
  const { from, to } = firstOf(value, today);
  const count = groups["count"] === undefined ? 1 : countOf(groups);
  const isBefore = groups["eve"] ?? groups["before"] ?? groups["previous"];
  const day = isBefore ? from - count : (to ?? from) + count;
  return day < today.day ? { kind: "past" } : said({ span: oneDay(day) });
}

function nearestTo({ weekday, before }: Groups, value: Said, today: Today): DayAtom {
  const { from, to } = firstOf(value, today);
  if (weekday === undefined)
    return said({ span: weekAround(before ? from - 7 : (to ?? from) + 7) });
  const day = nextWeekday(weekdayNamed(weekday), before ? from - 8 : (to ?? from));
  return day < today.day ? { kind: "past" } : said({ span: oneDay(day) });
}

function readBesideThis(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  return longest(
    [[BESIDE_THIS, daysAway] as const, [NEAREST_TO, nearestTo] as const].map(([pattern, move]) => {
      const beside = canon.read(pattern, index);
      const target = beside && readPhrase(canon, beside.next, { ...context, isAsked: false });
      if (target?.value.kind !== "day") return null;
      return {
        value: move(beside?.value ?? {}, target.value.said, context.today),
        next: target.next,
      };
    }),
  );
}

const BEFORE_THAT = rule(
  "antes(?: disso| dess[ae] (?:dia|data))?(?! (?:d[aeo]s?|que|[ao]s?|\\d+|mesmo)(?: |$))",
);
const AFTER_THAT = rule("depois (?:disso|dess[ae] (?:dia|data))");
const OTHER = rule(
  "(?:so )?(?:n?[oa]|para [oa]) outr[oa](?= (?:,|\\.|!|\\?|\\)|\\n|as|ou|de|da|pode|poderia|serve|seria|a partir|depois|daria|sim|entao|mesmo)(?: |$)|$)",
);

/** O que se diz a partir de um dia que a mensagem já trouxe. */
export function readFromThat(
  canon: Canon,
  index: number,
  /** `isExplained`: o dia só explica o pedido, como em "viajo dia 10, tem antes?". */
  that: { said: Said; isExplained: boolean; hasHours: boolean },
  today: Today,
): Found<DayAtom> | null {
  const beside = canon.read(BESIDE_THAT, index);
  if (beside) return { value: daysAway(beside.value, that.said, today), next: beside.next };
  const { from, to } = firstOf(that.said, today);
  const before = that.isExplained ? canon.read(BEFORE_THAT, index) : null;
  if (before && from > today.day) {
    return { value: said({ span: { from: today.day, to: from - 1 } }), next: before.next };
  }
  const after = canon.read(AFTER_THAT, index);
  if (after)
    return { value: said({ span: { from: (to ?? from) + 1, to: null } }), next: after.next };
  // "Terça que vem não, a outra". Em "sábado, um às 14h e o outro às 15h", é o horário.
  const other = that.hasHours ? null : canon.read(OTHER, index);
  const { weekdays, which, span } = that.said;
  if (other && weekdays?.length === 1 && which !== "every") {
    return { value: said({ weekdays, which: "after" }), next: other.next };
  }
  // "Semana que vem ou na outra", "esse fim de semana não, no outro".
  if (!other || weekdays || !span || span.to === null) return null;
  const length = span.to - span.from;
  if (weekdayOf(span.to) !== 0 || length > 6) return null;
  const following = { from: span.to + (length === 1 ? 6 : 1), to: span.to + 7 };
  return { value: said({ span: following }), next: other.next };
}

// ─── Limites ────────────────────────────────────────────────────────────────

const LIMITS: [pattern: RegExp, limit: (days: Span, today: Today) => Span][] = [
  [
    rule("(?:ate|no maximo(?: ate)?|no mais tardar(?: ate)?)(?: (?:o|a|no|na))?"),
    ({ to }, { day }) => ({ from: day, to }),
  ],
  [rule("antes(?: d[eoa]s?)?"), ({ from }, { day }) => ({ from: day, to: from - 1 })],
  [rule("(?:a partir|desde|comecando)(?: (?:d[eoa]|n[ao]))?"), ({ from }) => ({ from, to: null })],
  [
    rule("(?:depois|passando|passad[oa]|apos)(?: d[eoa]s?)?(?: [oa])?"),
    ({ from, to }) => ({ from: (to ?? from) + 1, to: null }),
  ],
  [
    rule("(?:por volta|perto) d[eo]|la (?:pel[ao]|por|para o)|mais ou menos(?: no| em)?"),
    ({ from, to }, { day }) => ({ from: Math.max(from - 2, day), to: to === null ? null : to + 2 }),
  ],
];

const ONWARD = rule("(?:em diante|para frente|para la|adiante|ou depois)");
const RANGE_START = rule("(?:d[eoa]|entre(?: [oa])?|desde)");
const RANGE_END = rule("(?:a|ao|ate|ate [oa]|e(?: [oa])?|-)");

/** Aplica um limite a cada uma das leituras possíveis do dia. */
function limited(target: Said, today: Today, limit: (days: Span) => Span): DayAtom {
  const { choices, doubt } = resolveDay(target, today);
  if (choices.length === 0) return { kind: "missing" };
  const [span, other] = choices.map(limit).filter(({ from, to }) => to === null || to >= from);
  // "Antes de hoje".
  if (!span) return { kind: "past" };
  return said({ span, ...(other && doubt && { instead: { span: other, doubt } }) });
}

function readLimit(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  const { today } = context;
  return longest(
    LIMITS.map(([pattern, limit]) => {
      const cue = canon.read(pattern, index);
      const target = cue && readPhrase(canon, cue.next, { ...context, isAsked: false });
      if (target?.value.kind !== "day") return null;
      const { value, next } = target;
      return { value: limited(value.said, today, (days) => limit(days, today)), next };
    }),
  );
}

/** "De hoje até sexta", "entre amanhã e quinta". */
function readRange(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  const { today } = context;
  const start = canon.read(RANGE_START, index);
  const from = start && readPhrase(canon, start.next, context);
  const link = from && canon.read(RANGE_END, from.next);
  const to = link && readPhrase(canon, link.next, context);
  if (from?.value.kind !== "day" || to?.value.kind !== "day") return null;
  // "De quinta e de sexta" são dois dias.
  if (canon.word(from.next) === "e" && canon.word(index) !== "entre") return null;
  const first = firstOf(from.value.said, today).from;
  const { value, next } = to;
  return {
    value: limited(value.said, today, (days) => ({
      from: Math.min(first, days.to ?? first),
      to: days.to,
    })),
    next,
  };
}

export function readDay(canon: Canon, index: number, context: DayContext): Found<DayAtom> | null {
  const phrase = readPhrase(canon, index, context);
  const onward = phrase && canon.read(ONWARD, phrase.next);
  return longest([
    phrase,
    onward && phrase.value.kind === "day"
      ? {
          value: limited(phrase.value.said, context.today, ({ from }) => ({ from, to: null })),
          next: onward.next,
        }
      : null,
    readLimit(canon, index, context),
    readRange(canon, index, context),
    readBesideThis(canon, index, context),
  ]);
}

// ─── Do que foi dito para a data ────────────────────────────────────────────

/** "Só volto sexta": de hoje até a véspera não dá. Nulo se é hoje. */
export function daysBefore(value: Said, today: Today): Said | null {
  const { from } = firstOf(value, today);
  return from > today.day ? { span: { from: today.day, to: from - 1 } } : null;
}

export interface Resolved {
  /** A primeira é a que vale. Havendo outra, há dúvida, e `doubt` diz qual. */
  choices: Days[];
  doubt: DayDoubt | null;
}

const certain = (span: Span, weekdays: readonly Weekday[] | null = null): Resolved => ({
  choices: [{ ...span, weekdays }],
  doubt: null,
});

const unsure = (doubt: DayDoubt, ...days: Day[]): Resolved => ({
  choices: [...new Set(days)].map((day) => ({ ...oneDay(day), weekdays: null })),
  doubt,
});

const firstOf = (value: Said, today: Today): Span =>
  resolveDay(value, today).choices[0] ?? oneDay(today.day);

export function resolveDay(value: Said, today: Today): Resolved {
  if (value.dayOfMonth !== undefined) return resolveDate(value, value.dayOfMonth, today);
  const span = spanOf(value, today);
  const { weekdays, instead } = value;
  if (!weekdays) {
    if (!span) return certain({ from: today.day, to: null });
    const { choices } = certain(span);
    if (!instead) return { choices, doubt: null };
    return { choices: [...choices, { ...instead.span, weekdays: null }], doubt: instead.doubt };
  }
  if (!span) return resolveWeekday(weekdays, value.which, today.day);
  const [weekday] = weekdays;
  if (weekdays.length > 1 || weekday === undefined) return certain(span, weekdays);
  // "Hoje, sexta", em uma quinta.
  if (isOneDay(span)) {
    if (weekdayOf(span.from) === weekday) return certain(span);
    return unsure("weekday_mismatch", span.from, nextWeekday(weekday, today.day));
  }
  const first = nextWeekday(weekday, span.from - 1);
  if (span.to !== null && span.to - span.from < 7) {
    if (first <= span.to) return certain(oneDay(first));
    // "Segunda dessa semana", dito na quarta.
    return unsure("already_passed", nextWeekday(weekday, today.day));
  }
  return certain(span, weekdays);
}

function spanOf({ span, month, year }: Said, today: Today): Span | null {
  if (month !== undefined) {
    const inYear = year ?? (month < today.month ? today.year + 1 : today.year);
    const [first, last] = monthBounds(inYear, month);
    const whole = untilToday({ from: first, to: last }, today);
    return span ? (overlap(span, whole) ?? span) : whole;
  }
  if (span) return span;
  if (year === undefined) return null;
  return untilToday(
    { from: mustExist(dayFrom(year, 1, 1)), to: mustExist(dayFrom(year, 12, 31)) },
    today,
  );
}

function resolveWeekday(weekdays: readonly Weekday[], which: Said["which"], today: Day): Resolved {
  const [weekday] = weekdays;
  if (weekdays.length > 1 || which === "every" || weekday === undefined) {
    return certain({ from: today, to: null }, weekdays);
  }
  const isToday = weekdayOf(today) === weekday;
  const next = nextWeekday(weekday, today);
  if (which === "after") return certain(oneDay(isToday ? next : next + 7));
  if (which === "this") return certain(oneDay(isToday ? today : next));
  if (which === undefined) {
    return isToday ? unsure("today_or_next_week", next, today) : certain(oneDay(next));
  }
  if (isToday) return certain(oneDay(next));
  const isThisWeek = mondayOf(next) === mondayOf(today);
  // Quem fala da sexta de amanhã diz "amanhã": "sexta que vem", na quinta, é a outra.
  if (isThisWeek && next - today === 1) return certain(oneDay(next + 7));
  // De quinta para "segunda que vem" não há dúvida: só há uma segunda na semana que vem.
  if (!isThisWeek && next - today > 1) return certain(oneDay(next));
  return unsure("which_week", next, next + 7);
}

/** Quantos dias depois de passar uma data ainda parece engano, e não a do ano que vem. */
const RECENT = 30;

function resolveDate(value: Said, dayOfMonth: number, today: Today): Resolved {
  const { weekdays, month, year, span } = value;
  if (span && isOneDay(span) && !agrees(value, span.from)) {
    const { choices } = resolveDate({ dayOfMonth, ...(month && { month }) }, dayOfMonth, today);
    return unsure("weekday_mismatch", span.from, choices[0]?.from ?? span.from);
  }
  const dates = datesWith(value, dayOfMonth, today);
  const [date] = dates;
  if (date === undefined) return { choices: [], doubt: null };
  const weekday = weekdays?.[0];
  if (weekday !== undefined && weekdayOf(date) !== weekday) {
    // "Quinta, dia 1", dito no meio do mês, pode ser o do mês que vem que cai na quinta.
    const fits = dates.find((other) => weekdayOf(other) === weekday);
    if (fits !== undefined && fits - today.day <= 31) return certain(oneDay(fits));
    const inThatWeek = mondayOf(date) + ((weekday + 6) % 7);
    const named = inThatWeek >= today.day ? inThatWeek : nextWeekday(weekday, today.day);
    return unsure("weekday_mismatch", date, named);
  }
  if (date < today.day) return unsure("already_passed", date);
  if (month !== undefined && year === undefined) {
    const thisYear = dayFrom(today.year, month, dayOfMonth);
    const isRecent = thisYear !== null && thisYear < today.day && today.day - thisYear <= RECENT;
    if (isRecent) return unsure("already_passed", date);
  }
  return certain(oneDay(date));
}

/** As próximas datas com aquele dia do mês, da mais perto para a mais longe. */
function datesWith({ month, year, span }: Said, dayOfMonth: number, today: Today): Day[] {
  if (month !== undefined) {
    const years = year === undefined ? [0, 1, 2, 3, 4].map((ahead) => today.year + ahead) : [year];
    return years
      .map((inYear) => dayFrom(inYear, month, dayOfMonth))
      .filter((day): day is Day => day !== null && (year !== undefined || day >= today.day));
  }
  const from = Math.max(span?.from ?? today.day, today.day);
  const start = civilOf(from);
  const months = [0, 1, 2, 3].map((ahead) => shiftMonth(start.year, start.month, ahead));
  return months
    .map(([inYear, inThe]) => dayFrom(inYear, inThe, dayOfMonth))
    .filter((day): day is Day => day !== null && day >= from);
}
