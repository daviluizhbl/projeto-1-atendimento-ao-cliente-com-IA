import type { ClockTime, IsoDate } from "./calendar.ts";

/** Que dia e que horas são no fuso do negócio. É o único ponto que lê o relógio. */
export function localNow(
  timeZone: string,
  instant: Date = new Date(),
): { date: IsoDate; time: ClockTime } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    ...{ year: "numeric", month: "2-digit", day: "2-digit" },
    ...{ hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}
