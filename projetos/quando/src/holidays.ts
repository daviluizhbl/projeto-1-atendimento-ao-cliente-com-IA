import { dayFrom, easterOf, mustExist, nextWeekday, type Day } from "./calendar.ts";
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

/** Os nove que a lei federal define (662/1949, 6.802/1980 e 14.759/2023) e a Sexta-feira Santa. */
const NATIONAL = [
  ...[fixed(1, 1), fixed(21, 4), fixed(1, 5), fixed(7, 9), fixed(12, 10), fixed(2, 11)],
  ...[fixed(15, 11), fixed(20, 11), fixed(25, 12), afterEaster(-2)],
];

type OfYear = (year: number) => Day;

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
  const nextHoliday = Math.min(...NATIONAL.map((day) => next(day, day, year, today).from));
  return longest([
    ...NAMED.map(([pattern, from, to = from]) => {
      const found = canon.read(pattern, index);
      return found && { value: next(from, to, year, today), next: found.next };
    }),
    generic && { value: { from: nextHoliday, to: nextHoliday }, next: generic.next },
  ]);
}
