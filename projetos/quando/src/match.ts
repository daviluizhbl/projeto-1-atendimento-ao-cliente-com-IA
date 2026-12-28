import { parseClock, parseIso, weekdayOf } from "./calendar.ts";
import type { ClockTime, IsoDate } from "./calendar.ts";
import type { DaySpan, HourSpan, Option, Reading } from "./reading.ts";

/** Um horário livre da agenda. */
export interface Slot {
  date: IsoDate;
  time: ClockTime;
}

/** Quanto "lá pelas 15h" estica para cada lado. */
const TOLERANCE = 30;

export function hasDay({ from, to, weekdays }: DaySpan, date: IsoDate): boolean {
  // AAAA-MM-DD se compara como texto.
  if (date < from || (to !== null && date > to)) return false;
  return weekdays === null || weekdays.includes(weekdayOf(parseIso(date)));
}

export function hasTime({ from, to, approximate }: HourSpan, time: ClockTime): boolean {
  const [minute, slack] = [parseClock(time), approximate ? TOLERANCE : 0];
  return minute >= parseClock(from) - slack && minute <= parseClock(to) + slack;
}

const covers = ({ day, hours }: Option, slot: Slot): boolean =>
  (day === null || hasDay(day, slot.date)) && (hours === null || hasTime(hours, slot.time));

/** Se o horário serve para quem escreveu. Quem não disse nada aceita qualquer um. */
export function accepts({ wanted, unwanted }: Reading, slot: Slot): boolean {
  const isWanted = wanted.length === 0 || wanted.some((option) => covers(option, slot));
  return isWanted && !unwanted.some((option) => covers(option, slot));
}

/** Os horários livres que servem, do mais cedo para o mais tarde. */
export function slotsThatFit<Free extends Slot>(reading: Reading, slots: readonly Free[]): Free[] {
  const order = reading.prefers === "latest" ? -1 : 1;
  return slots
    .filter((slot) => accepts(reading, slot))
    .sort((a, b) => a.date.localeCompare(b.date) || order * a.time.localeCompare(b.time));
}

/** O dia pedido, quando é um só e exato. */
export function exactDate({ wanted }: Reading): IsoDate | null {
  const dates = new Set(wanted.map(({ day }) => (day?.from === day?.to ? day?.from : undefined)));
  const [date] = dates;
  return dates.size === 1 ? (date ?? null) : null;
}

/** A hora pedida, quando é uma só e exata. */
export function exactTime({ wanted }: Reading): ClockTime | null {
  const times = new Set(
    wanted.map(({ hours }) => (hours?.from === hours?.to ? hours?.from : undefined)),
  );
  const [time] = times;
  return times.size === 1 ? (time ?? null) : null;
}
