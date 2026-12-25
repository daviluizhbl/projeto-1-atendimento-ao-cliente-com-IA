import { addMinutes } from "date-fns";
import { addDaysToDate, localDate } from "@/lib/time";
import type { BookableService } from "@/server/modules/catalog/service-offer";
import type { DateSpan } from "./agenda-data";
import {
  busyTimeOn,
  isFree,
  MINUTE_MS,
  occupiedRange,
  slotsBetween,
  type Agenda,
} from "./availability";
import type { Business } from "./business";

/**
 * Quem está marcando. O cliente segue a grade e a antecedência do serviço; a equipe encaixa
 * em qualquer minuto livre.
 */
export type BookedBy = "customer" | "staff";

export interface BookingRules {
  business: Business;
  service: BookableService;
  bookedBy: BookedBy;
  now: Date;
}

/** Um horário livre e quem pode atender nele. O primeiro é quem `chooseHost` escolheria. */
export interface Opening {
  startsAt: Date;
  professionalIds: string[];
}

/** Os horários livres do período, em ordem. */
export function listOpenings(
  agendas: readonly Agenda[],
  rules: BookingRules,
  span: DateSpan,
): Opening[] {
  const hostsByStart = new Map<number, Set<string>>();
  for (const agenda of agendas) {
    for (const start of startsIn(agenda, rules, span)) {
      const hosts = hostsByStart.get(start) ?? new Set();
      hostsByStart.set(start, hosts.add(agenda.professionalId));
    }
  }
  const orderOn = new Map<string, string[]>();
  return [...hostsByStart]
    .sort(([a], [b]) => a - b)
    .map(([start, hosts]) => {
      const startsAt = new Date(start);
      const date = localDate(startsAt, rules.business.timezone);
      const order = orderOn.get(date) ?? emptiestFirst(agendas, date);
      orderOn.set(date, order);
      return { startsAt, professionalIds: order.filter((id) => hosts.has(id)) };
    });
}

/** Período em que o atendimento inteiro precisa caber. */
export interface TimeWindow {
  from: Date;
  until: Date;
}

/** As datas em que um atendimento pode começar sem sair da janela. */
export const datesOf = ({ from, until }: TimeWindow, timezone: string): DateSpan => ({
  from: localDate(from, timezone),
  to: localDate(until, timezone),
});

export function openingsWithin(
  agendas: readonly Agenda[],
  rules: BookingRules,
  window: TimeWindow,
): Opening[] {
  const lastStart = addMinutes(window.until, -rules.service.durationMinutes);
  return listOpenings(agendas, rules, datesOf(window, rules.business.timezone)).filter(
    ({ startsAt }) => window.from <= startsAt && startsAt <= lastStart,
  );
}

/** Começa por quem tem o dia mais vazio, para a agenda da equipe encher por igual. */
const emptiestFirst = (agendas: readonly Agenda[], date: string): string[] =>
  agendas
    .map((agenda) => ({ id: agenda.professionalId, busy: busyTimeOn(agenda, date) }))
    .sort((a, b) => a.busy - b.busy || (a.id < b.id ? -1 : 1))
    .map(({ id }) => id);

/** Quem atende neste horário, ou nulo se ninguém pode. Entre vários, o de dia mais vazio. */
export function chooseHost(
  agendas: readonly Agenda[],
  rules: BookingRules,
  startsAt: Date,
): string | null {
  const date = localDate(startsAt, rules.business.timezone);
  const able = agendas.filter((agenda) => accepts(agenda, rules, startsAt, date));
  return emptiestFirst(able, date).at(0) ?? null;
}

/** Os mais próximos do horário desejado, devolvidos em ordem de relógio. */
export function nearestOpenings(
  openings: readonly Opening[],
  wanted: Date,
  limit: number,
): Opening[] {
  const distance = ({ startsAt }: Opening) => Math.abs(startsAt.getTime() - wanted.getTime());
  return [...openings]
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, limit)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Última data que um cliente pode marcar hoje. */
export const lastBookableDate = ({ business, service, now }: Omit<BookingRules, "bookedBy">) =>
  addDaysToDate(localDate(now, business.timezone), service.maxAdvanceDays);

function accepts(agenda: Agenda, rules: BookingRules, startsAt: Date, date: string): boolean {
  if (rules.bookedBy === "customer") {
    return startsIn(agenda, rules, { from: date, to: date }).includes(startsAt.getTime());
  }
  // Quem chegou sem hora marcada é registrado com o atendimento já em andamento.
  const endsAt = startsAt.getTime() + rules.service.durationMinutes * MINUTE_MS;
  const occupied = occupiedRange(startsAt.getTime(), rules.service);
  return endsAt > rules.now.getTime() && isFree(agenda, occupied);
}

function startsIn(agenda: Agenda, rules: BookingRules, { from, to }: DateSpan): number[] {
  const { business, service, bookedBy, now } = rules;
  const isCustomer = bookedBy === "customer";
  const lastDate = lastBookableDate(rules);
  const earliest = now.getTime() + (isCustomer ? service.minAdvanceMinutes * MINUTE_MS : 0);
  return slotsBetween(
    agenda,
    service,
    { from, to: isCustomer && lastDate < to ? lastDate : to },
    business.slotStepMinutes,
  ).filter((start) => start >= earliest);
}
