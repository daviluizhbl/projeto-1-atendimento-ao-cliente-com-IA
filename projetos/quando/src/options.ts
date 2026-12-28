import { LAST_MINUTE, weekdayOf, type Minute } from "./calendar.ts";
import type { Canon } from "./canon.ts";
import {
  daysBefore,
  merge,
  resolveDay,
  type DayDoubt,
  type Resolved,
  type Said,
  type Today,
} from "./days.ts";
import type { Face, HoursAtom, Window } from "./hours.ts";
import { isAtom, type Atom, type Role, type Token } from "./roles.ts";
import type { Days, Span } from "./span.ts";

/** O que foi dito da hora. Como em `Said`, cada pedaço estreita os outros. */
interface HoursSaid {
  clock?: Face;
  isApproximate?: boolean;
  from?: { face: Face; isLoose: boolean };
  /** `isLate`: "chego às 7" fala da noite. */
  until?: { face: Face; isInclusive: boolean; isLate?: boolean };
  between?: [from: Face, to: Face];
  period?: Window;
}

type Words = [from: number, to: number];

interface Item<Value> {
  value: Value;
  /** As palavras que o dizem, para citar na pergunta. */
  words: Words[];
  /** "Menos segunda": todas as segundas. */
  isExcept?: boolean;
}

/** Os dias e as horas que se combinam entre si: "quinta ou sexta, às 15 ou 16h" são quatro. */
interface Block {
  days: Item<Said>[];
  hours: Item<HoursSaid>[];
  isHoursFirst: boolean;
  last: "day" | "hours";
  /** O que vier depois começa outro bloco. */
  isClosed?: boolean;
  /** "Preciso estar pronta sábado às 18h": sem a hora, o sábado não é recusado. */
  needsHours?: boolean;
}

/** Nenhum pedido tem tantos. Sem o limite, os pares de uma mensagem gigante prenderiam o processo. */
const MOST_DAYS = 31;
const MOST_HOURS = 24;

/**
 * Como um pedaço se liga ao anterior. "Close": sem nada no meio, um explica o outro. "Apart": é
 * outra recusa, como em "não posso de manhã, trabalho até as 14h".
 */
type Link = "close" | "loose" | "or" | "stop" | "apart";

const JOINING = /^(?:d[aeo]s?|n[ao]s?|em|dia|para|as|a|o|la|que|e)?$/;

function linkBetween(tokens: readonly Token[], canon: Canon, from: Atom, to: Atom): Link {
  const between = tokens.slice(from.at + 1, to.at);
  const cues = between.flatMap((token) => (isAtom(token) ? [] : [token.cue]));
  if (cues.some((cue) => cue === "stop" || cue === "question")) return "stop";
  const isRefusal = from.role === "unwanted";
  if (isRefusal && cues.some((cue) => ["busy", "leaving", "deadline"].includes(cue)))
    return "apart";
  if (cues.some((cue) => ["or", "and", "not", "no"].includes(cue))) return "or";
  if (cues.length > 0 || !JOINING.test(canon.slice(from.to, to.from))) return "loose";
  return "close";
}

// ─── Horas que se completam ─────────────────────────────────────────────────

/** "Saio às 18h", "chego à noite": só não serve o que vem antes. Nulo em "trabalho até as 18h". */
function leavingFace(atom: HoursAtom): Face | null {
  switch (atom.kind) {
    case "clock":
    case "from":
      return atom.face;
    case "between":
      return atom.to;
    case "period":
      return [atom.window.from];
    case "until":
    case "missing":
      return null;
  }
}

function saidOf(atom: HoursAtom, refuses: Atom["refuses"]): HoursSaid | null {
  const leaving = refuses === "before" ? leavingFace(atom) : null;
  if (leaving) return { until: { face: leaving, isInclusive: false, isLate: true } };
  if (refuses === "after" && (atom.kind === "clock" || atom.kind === "until")) {
    return { from: { face: atom.face, isLoose: false } };
  }
  switch (atom.kind) {
    case "clock":
      return { clock: atom.face, isApproximate: atom.isApproximate };
    case "between":
      return { between: [atom.from, atom.to] };
    case "from":
      return { from: atom };
    case "until":
      return { until: atom };
    case "period":
      return { period: atom.window };
    case "missing":
      return null;
  }
}

const isInside = (window: Window, minute: Minute): boolean =>
  window.from <= minute && minute <= window.to;

/** As duas juntas, ou nulo se são alternativas: "às 15h" e "às 16h". */
function meet(a: HoursSaid, b: HoursSaid, isApposed: boolean): HoursSaid | null {
  if ((a.from && b.from) ?? (a.until && b.until) ?? (a.between && b.between)) return null;
  const both: HoursSaid = { ...a, ...b };
  if (a.clock && b.clock) {
    const same = a.clock.filter((minute) => b.clock?.includes(minute));
    return same.length > 0 ? { ...both, clock: same } : null;
  }
  if (a.period && b.period) {
    const period = {
      from: Math.max(a.period.from, b.period.from),
      to: Math.min(a.period.to, b.period.to),
    };
    if (period.from > period.to) return null;
    both.period = period;
  }
  const { clock, from, until, between, period } = both;
  if ((clock || between) && (from || until)) return null;
  if (clock && between) return null;
  if (!period)
    return !from || !until || from.face.some((x) => until.face.some((y) => x < y)) ? both : null;
  if (clock && !clock.some((minute) => isInside(period, minute))) {
    // "De manhã às 14h": a hora é mais exata que a parte do dia.
    return isApposed ? { clock, isApproximate: both.isApproximate ?? false } : null;
  }
  const fits =
    (from?.face.some((minute) => minute <= period.to) ?? true) &&
    (until?.face.some((minute) => minute >= period.from) ?? true) &&
    (between?.[0].some((minute) => isInside(period, minute)) ?? true);
  return fits ? both : null;
}

// ─── Blocos ─────────────────────────────────────────────────────────────────

const wordsOf = ({ from, to }: Atom): Words => [from, to];

interface Placed {
  atom: Atom;
  /** Como se liga ao anterior e ao seguinte. */
  link: Link;
  next: { type: "day" | "hours"; link: Link } | undefined;
  /** Como o seguinte se liga ao que vem depois dele. */
  after: { type: "day" | "hours"; link: Link } | undefined;
}

function place(atoms: readonly Atom[], tokens: readonly Token[], canon: Canon): Placed[] {
  const links = atoms.map((atom, index) => {
    const previous = atoms[index - 1];
    return previous ? linkBetween(tokens, canon, previous, atom) : "stop";
  });
  const at = (index: number) => {
    const [atom, link] = [atoms[index], links[index]];
    return atom && link && { type: atom.value.type, link };
  };
  return atoms.map((atom, index) => ({
    atom,
    link: links[index] ?? "stop",
    next: at(index + 1),
    after: at(index + 2),
  }));
}

function blocksOf(placed: readonly Placed[], canon: Canon, today: Today): Block[] {
  const blocks: Block[] = [];
  const open = (block: Partial<Block> & Pick<Block, "last">) => {
    blocks.push({ days: [], hours: [], isHoursFirst: block.last === "hours", ...block });
  };
  for (const { atom, link, next, after } of placed) {
    const { type } = atom.value;
    const last = blocks.at(-1);
    const block = link === "apart" || last?.isClosed ? undefined : last;
    const words = wordsOf(atom);
    if (atom.value.type === "day") {
      if (atom.value.atom.kind !== "day") continue;
      const { said } = atom.value.atom;
      if (atom.refuses === "before") {
        const value = daysBefore(said, today);
        if (value) open({ days: [{ value, words: [words] }], last: type, isClosed: true });
        continue;
      }
      const item = { value: said, words: [words], isExcept: atom.isExcept };
      if (atom.isFix && block && block.days.length > 0) block.days.pop();
      const needsHours = atom.refuses === "after";
      if (!block) open({ days: [item], last: type, needsHours });
      else if (!addDay(block, item, link, canon)) open({ days: [item], last: type, needsHours });
    } else {
      const value = saidOf(atom.value.atom, atom.refuses);
      if (!value) continue;
      const item = { value, words: [words] };
      if (atom.isFix && block && block.hours.length > 0) block.hours.pop();
      // Em "quinta às 15h ou às 16h na sexta", as 16h são da sexta.
      const isOfNextDay =
        link !== "close" &&
        next?.type === "day" &&
        next.link === "close" &&
        !(after?.type === "hours" && after.link === "close");
      const startsOver = block !== undefined && block.days.length > 0 && isOfNextDay;
      if (!block || startsOver) open({ hours: [item], last: type });
      else addHours(block, item, link);
    }
  }
  return blocks.filter(({ hours, needsHours }) => !needsHours || hours.length > 0);
}

/** Falso se o dia começa outro bloco. */
function addDay(block: Block, item: Item<Said>, link: Link, canon: Canon): boolean {
  const last = block.days.at(-1);
  if (!last) {
    block.days.push(item);
    block.last = "day";
    return true;
  }
  if (link !== "or") {
    const merged = merge(last.value, item.value, link === "close");
    if (merged) {
      shareBackwards(block.days, item.value);
      block.days[block.days.length - 1] = { value: merged, words: [...last.words, ...item.words] };
      block.last = "day";
      return true;
    }
  }
  if (block.hours.length > 0 && !(block.isHoursFirst && block.last === "day")) return false;
  const isSuffixed = STARTS_WITH_DAY.test(canon.slice(...(item.words[0] ?? [0, 0])));
  if (isSuffixed) shareBackwards(block.days, item.value);
  if (block.days.length < MOST_DAYS) {
    block.days.push({ ...item, value: inherited(last, item.value, canon) });
  }
  block.last = "day";
  return true;
}

const STARTS_WITH_DAY =
  /^(?:(?:d?[ao]s? )?dias? )?(?:domingo|segunda|terca|quarta|quinta|sexta|sabado|\d{1,2}|1o)(?: |$)/;

/** Em "5 ou 6 de março" e "quinta ou sexta que vem", o fim da frase vale para os dois. */
function shareBackwards(days: Item<Said>[], { month, year, span, instead, which }: Said): void {
  for (const day of days) {
    const { value } = day;
    if (value.span || value.month !== undefined) continue;
    const isBareNumber = value.dayOfMonth !== undefined;
    const isBareWeekday = !isBareNumber && value.weekdays?.length === 1 && !value.which;
    if (isBareNumber && month !== undefined) {
      day.value = { ...value, month, ...(year !== undefined && { year }) };
    } else if (isBareWeekday && (span || (which && which !== "every"))) {
      day.value = {
        ...value,
        ...(span && { span }),
        ...(instead && { instead }),
        ...(which && { which }),
      };
    }
  }
}

/** Em "semana que vem, quinta ou sexta", a semana vale para as duas. */
function inherited(previous: Item<Said>, value: Said, canon: Canon): Said {
  const { weekdays, dayOfMonth, month, year, span } = previous.value;
  if (value.span || value.month !== undefined || value.which) return value;
  // "Toda segunda, quarta e sexta".
  if (previous.value.which === "every" && weekdays?.length === 1 && value.weekdays) {
    return { ...value, which: "every" };
  }
  if (value.dayOfMonth !== undefined && dayOfMonth !== undefined && month !== undefined) {
    return { ...value, month, ...(year !== undefined && { year }) };
  }
  const isPrefixed = !STARTS_WITH_DAY.test(canon.slice(...(previous.words[0] ?? [0, 0])));
  if (!isPrefixed || !value.weekdays || !weekdays) return value;
  return { ...value, ...(span && { span }), ...(month && { month }), ...(year && { year }) };
}

function addHours(block: Block, item: Item<HoursSaid>, link: Link): void {
  const last = block.hours.at(-1);
  const isBound = item.value.until && last?.value.from;
  const merged =
    last && (link !== "or" || isBound) ? meet(last.value, item.value, link === "close") : null;
  if (last && merged) {
    block.hours[block.hours.length - 1] = { value: merged, words: [...last.words, ...item.words] };
  } else if (block.hours.length < MOST_HOURS) {
    block.hours.push(item);
  }
  block.last = "hours";
}

// ─── Do bloco para as opções ────────────────────────────────────────────────

export interface HoursWindow extends Window {
  isApproximate: boolean;
}

export type HoursDoubt = "am_pm" | "already_passed";

export interface Choice {
  day: Days | null;
  hours: HoursWindow | null;
}

export interface RawDoubt {
  kind: DayDoubt | HoursDoubt | "does_not_exist";
  /** De que se duvida: do dia ou da hora. */
  about: "day" | "hours";
  words: Words[];
  days: Days[];
  hours: HoursWindow[];
}

export interface Clock {
  today: Today;
  now: Minute;
  open: Window;
}

/** Aplica cada critério enquanto sobrar alguém. */
function narrow<Value>(values: readonly Value[], ...tests: ((value: Value) => boolean)[]): Value[] {
  return tests.reduce<Value[]>(
    (left, test) => (left.some(test) ? left.filter(test) : left),
    [...values],
  );
}

/** As janelas que a hora dita pode ser. A primeira é a que vale. */
function windowsOf(said: HoursSaid, { now, open }: Clock, isToday: boolean): HoursWindow[] {
  const { clock, between, from, until, period } = said;
  const isFuture = (minute: Minute) => !isToday || minute >= now;
  const isOpen = (minute: Minute) => isInside(open, minute);
  const exactly = (window: Window): HoursWindow => ({ ...window, isApproximate: false });

  if (clock) {
    const minutes = narrow(clock, (x) => !period || isInside(period, x), isFuture, isOpen);
    const isApproximate = said.isApproximate ?? false;
    return minutes.map((minute) => ({ from: minute, to: minute, isApproximate }));
  }
  if (between || (from && until)) {
    const [starts, ends] = between ?? [from?.face ?? [], until?.face ?? []];
    const last = until && !until.isInclusive ? 1 : 0;
    const pairs = starts.flatMap((start) =>
      ends.map((end) => ({ from: start, to: end > start ? end - last : LAST_MINUTE, end })),
    );
    const fitting = narrow(
      pairs,
      (pair) => pair.end > pair.from,
      (pair) => !period || (isInside(period, pair.from) && isInside(period, pair.to)),
      (pair) => isOpen(pair.from) && pair.to <= open.to + 1,
    );
    const shortest = Math.min(...fitting.map((pair) => pair.to - pair.from));
    return fitting
      .filter((pair) => pair.to - pair.from === shortest)
      .map((pair) => exactly({ from: pair.from, to: pair.to }));
  }
  if (from) {
    const starts = narrow(from.face, (x) => !period || x <= period.to, isOpen);
    // "Depois das 7" fala da noite: de manhã, quase tudo é depois das 7.
    if (from.isLoose) starts.reverse();
    return starts.map((start) => {
      const window = { from: Math.max(start, period?.from ?? 0), to: period?.to ?? LAST_MINUTE };
      return exactly(window);
    });
  }
  if (until) {
    const ends = narrow(until.face, (x) => !period || x > period.from, isOpen);
    if (until.isInclusive || until.isLate) ends.reverse();
    return ends.map((end) =>
      exactly({
        from: period?.from ?? 0,
        to: Math.min(until.isInclusive ? end : end - 1, period?.to ?? LAST_MINUTE),
      }),
    );
  }
  return period ? [exactly(period)] : [];
}

export interface Options {
  options: Choice[];
  doubts: RawDoubt[];
}

/**
 * O dia de uma hora dita sem ele. Em "quinta não posso de manhã", a manhã recusada é a de quinta;
 * em "amanhã de manhã não dá, só à tarde", a tarde é a de amanhã.
 */
function borrowedDays(block: Block, role: Role, tokens: readonly Token[]): Item<Said>[] {
  const start = block.hours[0]?.words[0]?.[0] ?? 0;
  const before = tokens.filter((token) => token.to <= start);
  const lastDay = before.findLastIndex(
    (token) => isAtom(token) && token.value.type === "day" && token.value.atom.kind === "day",
  );
  const token = before[lastDay];
  if (!isAtom(token) || token.value.type !== "day" || token.value.atom.kind !== "day") return [];
  const between = before.slice(lastDay + 1);
  const isSameSentence = !between.some(
    (other) => !isAtom(other) && (other.cue === "stop" || other.cue === "question"),
  );
  const isRefusedInPart =
    token.role === "unwanted" &&
    between.some(
      (other) => isAtom(other) && other.value.type === "hours" && other.role === "unwanted",
    );
  const isBorrowed = role === "wanted" ? isRefusedInPart : role === "unwanted" && isSameSentence;
  return isBorrowed ? [{ value: token.value.atom.said, words: [wordsOf(token)] }] : [];
}

/** Do primeiro ao último dia que se quer, se é mais de um. */
export function rangeOf(options: readonly Choice[]): Span | null {
  const days = options.flatMap(({ day }) => (day && day.from !== day.to ? [day] : []));
  const [first, ...others] = days;
  if (!first) return null;
  return others.reduce<Span>(
    (range, { from, to }) => ({
      from: Math.min(range.from, from),
      to: range.to === null || to === null ? null : Math.max(range.to, to),
    }),
    { from: first.from, to: first.to },
  );
}

const isWeekend = (span: Span | undefined): boolean =>
  span !== undefined && span.to === span.from + 1 && weekdayOf(span.from) === 6;

/**
 * "Semana que vem, menos sexta" recusa a sexta da semana que vem, e não a desta. "Qualquer dia,
 * menos segunda", todas; já em "não posso segunda, qualquer outro dia dá", é só a próxima.
 */
function refusedDay({ value, isExcept }: Item<Said>, wanted: Span | null, today: Today): Said {
  const span = isExcept ? (wanted ?? { from: today.day, to: null }) : wanted;
  // "Menos fim de semana".
  if (isExcept && span && isWeekend(value.span)) return { weekdays: [0, 6], span };
  const isBare = Object.keys(value).length === 1 && value.weekdays?.length === 1;
  if (!isBare) return value;
  return span && (isExcept || span.to !== null) ? { ...value, span } : value;
}

export function optionsOf(
  tokens: readonly Token[],
  role: Role,
  canon: Canon,
  clock: Clock,
  /** Para o que se recusa: de que dia a que dia se quer. */
  wanted: Span | null = null,
): Options {
  const atoms = tokens.filter(isAtom).filter((atom) => atom.role === role);
  const doubts: RawDoubt[] = [];
  for (const atom of atoms) {
    if (atom.value.atom.kind !== "missing") continue;
    const about = atom.value.type;
    doubts.push({ kind: "does_not_exist", about, words: [wordsOf(atom)], days: [], hours: [] });
  }

  const options: Choice[] = [];
  const blocks = blocksOf(place(atoms, tokens, canon), canon, clock.today);
  const hasDay = blocks.some((block) => block.days.length > 0);
  for (const block of blocks) {
    if (role !== "wanted" ? block.days.length === 0 : !hasDay) {
      block.days = borrowedDays(block, role, tokens);
    }
    const days = block.days.map((item) => {
      const value = role === "unwanted" ? refusedDay(item, wanted, clock.today) : item.value;
      return { item, ...resolveDay(value, clock.today) };
    });
    for (const day of days) {
      const { doubt, choices, item } = day;
      if (doubt)
        doubts.push({ kind: doubt, about: "day", words: item.words, days: choices, hours: [] });
    }
    const chosen: (Days | null)[] = days.flatMap((day: Resolved) => day.choices.slice(0, 1));
    if (block.days.length === 0) chosen.push(null);
    for (const day of chosen) {
      const isToday = day?.from === clock.today.day && day.to === clock.today.day;
      const hours = block.hours.map((item) => ({
        item,
        windows: windowsOf(item.value, clock, isToday),
      }));
      const isShared = chosen.length > 1;
      for (const { item, windows } of hours) {
        const [window] = windows;
        if (!window) continue;
        const isGone = isToday && window.to < clock.now;
        // "Hoje ou amanhã de manhã", dito à tarde: a manhã é só a de amanhã.
        if (isGone && isShared) {
          options.push({ day, hours: null });
          continue;
        }
        if (isGone) {
          doubts.push({
            ...{ kind: "already_passed", about: "hours" },
            ...{ words: item.words, days: [], hours: [window] },
          });
        } else if (windows.length > 1) {
          doubts.push({
            kind: "am_pm",
            about: "hours",
            words: item.words,
            days: [],
            hours: windows,
          });
        }
        options.push({ day, hours: window });
      }
      if (hours.length === 0) options.push({ day, hours: null });
    }
  }
  return { options: unique(options), doubts: unique(doubts) };
}

function unique<Value>(values: readonly Value[]): Value[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = JSON.stringify(value);
    return !seen.has(key) && Boolean(seen.add(key));
  });
}
