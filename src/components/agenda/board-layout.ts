import { overlaps, type Range } from "@/lib/ranges";
import { localDate, minuteOfDay } from "@/lib/time";

// A geometria do quadro da agenda: tudo em minutos do dia local.

const DAY_MINUTES = 24 * 60;
/** Um dia sem nada marcado e sem expediente ainda mostra um quadro. */
const DEFAULT_HOURS: Range = { start: 8, end: 18 };
const SHORTEST_DRAWN_MINUTES = 15;

/** A parte do intervalo que cai no dia: o que vira a noite é cortado à meia-noite. */
export function minutesOn(
  date: string,
  { startsAt, endsAt }: { startsAt: Date; endsAt: Date },
  timezone: string,
): Range {
  const at = (instant: Date): number => {
    const day = localDate(instant, timezone);
    if (day === date) return minuteOfDay(instant, timezone);
    return day < date ? 0 : DAY_MINUTES;
  };
  return { start: at(startsAt), end: at(endsAt) };
}

/** O que dura menos é desenhado como um quarto de hora: menor que isso, o dedo erra o alvo. */
export function tallEnoughToTouch<Item extends Range>(item: Item): Item {
  const start = Math.min(item.start, DAY_MINUTES - SHORTEST_DRAWN_MINUTES);
  return { ...item, start, end: Math.max(item.end, start + SHORTEST_DRAWN_MINUTES) };
}

/** As horas cheias que mostram todos os intervalos. */
export function visibleHours(ranges: readonly Range[]): Range {
  if (ranges.length === 0) return DEFAULT_HOURS;
  return {
    start: Math.floor(Math.min(...ranges.map(({ start }) => start)) / 60),
    end: Math.ceil(Math.max(...ranges.map(({ end }) => end)) / 60),
  };
}

export type Placed<Item> = Item & {
  /** A faixa em que fica, a partir da esquerda, e quantas dividem a largura com ela. */
  lane: number;
  lanes: number;
};

/** Põe lado a lado o que se sobrepõe, como a falta e quem foi encaixado no lugar dela. */
export function placeSideBySide<Item extends Range>(items: readonly Item[]): Placed<Item>[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const groups: Item[][] = [];
  let groupEnd = -1;
  for (const item of sorted) {
    if (item.start >= groupEnd) groups.push([]);
    groups.at(-1)?.push(item);
    groupEnd = Math.max(groupEnd, item.end);
  }
  return groups.flatMap(spread);
}

function spread<Item extends Range>(group: readonly Item[]): Placed<Item>[] {
  const lanes: Item[][] = [];
  const placed = group.map((item) => {
    const free = lanes.findIndex((lane) => !lane.some((other) => overlaps(other, item)));
    const lane = free === -1 ? lanes.length : free;
    (lanes[lane] ??= []).push(item);
    return { ...item, lane };
  });
  return placed.map((item) => ({ ...item, lanes: lanes.length }));
}
