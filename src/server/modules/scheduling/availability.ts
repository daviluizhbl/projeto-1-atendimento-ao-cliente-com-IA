import { contains, intersectRanges, subtractRanges, type Range } from "@/lib/ranges";
import { addDaysToDate, datesBetween, instantAt, localDate, weekdayOf } from "@/lib/time";

// Motor de disponibilidade: só contas, sem banco e sem relógio. Instantes em milissegundos.

export const MINUTE_MS = 60_000;

/** Horário que se repete toda semana, em minutos desde a meia-noite local. */
export interface WeeklyInterval {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/** Tudo o que decide quando um profissional pode atender. */
export interface Agenda {
  professionalId: string;
  timezone: string;
  openingHours: readonly WeeklyInterval[];
  /** Datas locais em que o negócio não abre. */
  closedDates: ReadonlySet<string>;
  shifts: readonly WeeklyInterval[];
  breaks: readonly WeeklyInterval[];
  /** Bloqueios e agendamentos, estes já com os intervalos de antes e depois. */
  busy: readonly Range[];
}

/** O que um atendimento toma da agenda. */
export interface Visit {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
}

/** O atendimento e os intervalos de antes e depois dele. */
export const occupiedRange = (startsAt: number, visit: Visit): Range => ({
  start: startsAt - visit.bufferBeforeMinutes * MINUTE_MS,
  end: startsAt + (visit.durationMinutes + visit.bufferAfterMinutes) * MINUTE_MS,
});

/**
 * As datas que um atendimento iniciado entre `from` e `to` pode alcançar. Duração e
 * intervalos têm teto de um dia cada (CHECK): um dia antes do início, dois depois.
 */
export const reachableDates = (from: string, to: string): string[] =>
  datesBetween(addDaysToDate(from, -1), addDaysToDate(to, 2));

/**
 * Inícios possíveis entre as datas `from` e `to`. A grade recomeça a cada volta ao trabalho
 * (abertura, fim da pausa): depois do almoço às 13:10, com passo de 15, vêm 13:10, 13:25...
 */
export function slotsBetween(
  agenda: Agenda,
  visit: Visit,
  { from, to }: { from: string; to: string },
  stepMinutes: number,
): number[] {
  const free = freeTime(agenda, reachableDates(from, to));
  return datesBetween(from, to)
    .flatMap((date) => workingTime(agenda, date))
    .flatMap(({ start, end }) => {
      const count = Math.ceil((end - start) / (stepMinutes * MINUTE_MS));
      return Array.from({ length: count }, (_, index) => start + index * stepMinutes * MINUTE_MS);
    })
    .filter((startsAt) => fits(free, occupiedRange(startsAt, visit)));
}

/** Se a faixa inteira cai em horário de trabalho livre, comece ela na grade ou não. */
export function isFree(agenda: Agenda, range: Range): boolean {
  const dateOf = (instant: number) => localDate(new Date(instant), agenda.timezone);
  const dates = datesBetween(dateOf(range.start), dateOf(range.end));
  return fits(freeTime(agenda, dates), range);
}

/** Quanto do dia já está tomado, em milissegundos. */
export function busyTimeOn(agenda: Agenda, date: string): number {
  const day = {
    start: instantAt(date, 0, agenda.timezone).getTime(),
    end: instantAt(date, 24 * 60, agenda.timezone).getTime(),
  };
  return intersectRanges(agenda.busy, [day]).reduce((sum, { start, end }) => sum + end - start, 0);
}

const fits = (free: readonly Range[], occupied: Range): boolean =>
  free.some((range) => contains(range, occupied));

/** Emendado de um dia para o outro: há quem atenda virando a meia-noite. */
const freeTime = (agenda: Agenda, dates: readonly string[]): Range[] =>
  subtractRanges(
    dates.flatMap((date) => workingTime(agenda, date)),
    agenda.busy,
  );

/** Funcionamento e turno ao mesmo tempo, menos as pausas. */
export function workingTime(agenda: Agenda, date: string): Range[] {
  if (agenda.closedDates.has(date)) return [];

  const weekday = weekdayOf(date);
  const onThisDay = (intervals: readonly WeeklyInterval[]): Range[] =>
    intervals
      .filter((interval) => interval.weekday === weekday)
      .map(({ startMinute, endMinute }) => ({ start: startMinute, end: endMinute }));

  const working = subtractRanges(
    intersectRanges(onThisDay(agenda.openingHours), onThisDay(agenda.shifts)),
    onThisDay(agenda.breaks),
  );
  return working.map(({ start, end }) => ({
    start: instantAt(date, start, agenda.timezone).getTime(),
    end: instantAt(date, end, agenda.timezone).getTime(),
  }));
}
