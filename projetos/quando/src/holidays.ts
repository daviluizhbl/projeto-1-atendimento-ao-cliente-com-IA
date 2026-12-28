import {
  civilOf,
  dayFrom,
  easterOf,
  isoOf,
  mustExist,
  nextWeekday,
  type Day,
  type IsoDate,
} from "./calendar.ts";
import { longest, rule, type Canon, type Found } from "./canon.ts";
import type { Span } from "./span.ts";

const fixed =
  (dayOfMonth: number, month: number) =>
  (year: number): Day =>
    mustExist(dayFrom(year, month, dayOfMonth));

/** O segundo domingo do mês, como o Dia das Mães (maio) e o dos Pais (agosto). */
const secondSunday =
  (month: number) =>
  (year: number): Day =>
    nextWeekday(0, mustExist(dayFrom(year, month, 1)) - 1) + 7;

const afterEaster =
  (days: number) =>
  (year: number): Day =>
    easterOf(year) + days;

type OfYear = (year: number) => Day;

/** Os nove que a lei federal define (662/1949, 6.802/1980 e 14.759/2023) e a Sexta-feira Santa. */
const NATIONAL: [name: string, on: OfYear][] = [
  ["Confraternização Universal", fixed(1, 1)],
  ["Sexta-feira Santa", afterEaster(-2)],
  ["Tiradentes", fixed(21, 4)],
  ["Dia do Trabalho", fixed(1, 5)],
  ["Independência do Brasil", fixed(7, 9)],
  ["Nossa Senhora Aparecida", fixed(12, 10)],
  ["Finados", fixed(2, 11)],
  ["Proclamação da República", fixed(15, 11)],
  ["Consciência Negra", fixed(20, 11)],
  ["Natal", fixed(25, 12)],
];

/** Os feriados nacionais do ano, na ordem. Os do estado e os da cidade ficam de fora. */
export const nationalHolidays = (year: number): { date: IsoDate; name: string }[] =>
  NATIONAL.map(([name, on]) => ({ date: isoOf(on(year)), name })).sort((a, b) =>
    a.date.localeCompare(b.date),
  );

export function nationalHolidaysBetween(from: Day, to: Day): Day[] {
  const [first, last] = [civilOf(from).year, civilOf(to).year];
  const years = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  return years
    .flatMap((year) => NATIONAL.map(([, on]) => on(year)))
    .filter((day) => day >= from && day <= to);
}

const NAMED: [pattern: RegExp, from: OfYear, to?: OfYear][] = [
  [rule("vesperas? d[eo] natal|ceia de natal"), fixed(24, 12)],
  [rule("(?:(?:o|no|do|ao|pelo|dia de) )?natal"), fixed(25, 12)],
  [rule("reveillon|vesperas? d[eo] ano novo|virada(?: d[eo] ano)?"), fixed(31, 12)],
  [rule("ano novo"), fixed(1, 1)],
  [rule("carnaval"), afterEaster(-50), afterEaster(-47)],
  [rule("sabado de carnaval"), afterEaster(-50)],
  [rule("domingo de carnaval"), afterEaster(-49)],
  [rule("segunda(?: feira)? de carnaval"), afterEaster(-48)],
  [rule("terca(?: feira)? de carnaval"), afterEaster(-47)],
  [rule("(?:quarta(?: feira)? de )?cinzas"), afterEaster(-46)],
  [rule("semana santa"), afterEaster(-6), afterEaster(0)],
  [rule("quinta(?: feira)? santa"), afterEaster(-3)],
  [rule("sexta(?: feira)? santa|sexta(?: feira)? da paixao|paixao de cristo"), afterEaster(-2)],
  [rule("sabado de aleluia"), afterEaster(-1)],
  [rule("(?:domingo de )?pascoa"), afterEaster(0)],
  [rule("corpus christi"), afterEaster(60)],
  [rule("dia da mulher|dia das mulheres"), fixed(8, 3)],
  [rule("tiradentes"), fixed(21, 4)],
  [rule("dia do trabalh(?:o|ador)"), fixed(1, 5)],
  [rule("dia das maes"), secondSunday(5)],
  [rule("dia dos namorados"), fixed(12, 6)],
  [rule("sao joao"), fixed(24, 6)],
  [rule("dia dos pais"), secondSunday(8)],
  [rule("(?:dia da )?independencia"), fixed(7, 9)],
  [rule("dia das criancas|nossa senhora aparecida"), fixed(12, 10)],
  [rule("(?:dia de )?finados"), fixed(2, 11)],
  [rule("proclamacao da republica"), fixed(15, 11)],
  [rule("(?:dia da )?consciencia negra"), fixed(20, 11)],
];

const HOLIDAY = rule("(?:proximo )?feriado(?: agora| que vem)?");

/** "Moro em Natal", "sou de Natal": a cidade. "Semana de Natal" e "antes do Natal" são a festa. */
function isCity(canon: Canon, index: number): boolean {
  if (canon.word(index) !== "natal") return false;
  const [before, previous] = [canon.word(index - 2), canon.word(index - 1)];
  if (previous === "de") return !/^(?:semana|feriado|antes|depois|festa|noite)$/.test(before);
  return /^(?:em|para|a)$/.test(previous);
}

/** A próxima vez que acontece. "Carnaval" com o carnaval em curso é o deste ano. */
function next(from: OfYear, to: OfYear, year: number, today: Day): Span {
  const isOver = to(year) < today;
  return isOver ? { from: from(year + 1), to: to(year + 1) } : { from: from(year), to: to(year) };
}

export function readHoliday(
  canon: Canon,
  index: number,
  { today, year }: { today: Day; year: number },
): Found<Span> | null {
  if (isCity(canon, index)) return null;
  const generic = canon.read(HOLIDAY, index);
  const nextHoliday = Math.min(...NATIONAL.map(([, on]) => next(on, on, year, today).from));
  return longest([
    ...NAMED.map(([pattern, from, to = from]) => {
      const found = canon.read(pattern, index);
      return found && { value: next(from, to, year, today), next: found.next };
    }),
    generic && { value: { from: nextHoliday, to: nextHoliday }, next: generic.next },
  ]);
}
