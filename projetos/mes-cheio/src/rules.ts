// Quando dá para marcar, contado de outro jeito que o do AgendaIA. Ele soma e subtrai faixas de
// tempo; aqui se pinta um dia minuto a minuto. Se os dois concordam, dificilmente é por acaso.

import { addDays, datesFrom, daysBetween, instantOf, localOf } from "./local.ts";
import { STEP, type Professional, type Service, type Shop, type Weekly } from "./shop.ts";
import { MINUTE } from "./timeline.ts";

export interface Span {
  from: number;
  to: number;
}

/** Vale de `since` até `until`. */
interface Dated {
  since: number;
  until: number;
}

/** A quem a mudança atingiu, segundo o AgendaIA: os IDs dos agendamentos. */
interface Affecting {
  affected: ReadonlySet<string>;
}

export interface Block extends Span, Dated, Affecting {
  id: string;
  /** Nulo: o negócio inteiro. */
  professionalId: string | null;
}

export interface Closure extends Dated, Affecting {
  id: string;
  date: string;
}

export interface Rota extends Dated, Affecting {
  professionalId: string;
  shifts: Weekly[];
  breaks: Weekly[];
}

/** O que ocupa a agenda de alguém. */
export interface Busy extends Span {
  professionalId: string;
}

export type Who = "customer" | "staff";

/** Um horário pedido, ou já marcado, com o ID que ganhou. */
interface Asked {
  id?: string;
  professionalId: string;
  service: Service;
  at: number;
}

const DAY_MINUTES = 1440;
const ALWAYS = { since: -Infinity, until: Infinity, affected: new Set<string>() };
/**
 * As regras como ficaram depois de tudo o que já se fez. Na correria, quem corre depois pode ter o
 * relógio um pouco atrás de quem correu antes, e vê o que ele gravou.
 */
export const LATEST = Number.MAX_VALUE;
const isOn = ({ since, until }: Dated, at: number): boolean => since <= at && at < until;
/** A mudança encontrou este agendamento já marcado: para ele, vale o que valia antes. */
const spares = ({ affected }: Affecting, id?: string): boolean =>
  id !== undefined && affected.has(id);

/** O que o atendimento toma da agenda, com os intervalos de antes e de depois. */
export const rangeOf = (at: number, { minutes, before, after }: Service): Span => ({
  from: at - before * MINUTE,
  to: at + (minutes + after) * MINUTE,
});

export const overlaps = (a: Span, b: Span): boolean => a.from < b.to && b.from < a.to;

/** As regras do negócio e tudo o que mudou nelas, com a hora de cada mudança. */
export class Rules {
  readonly blocks: Block[] = [];
  readonly closures: Closure[];
  readonly rotas: Rota[];
  readonly shop: Shop;
  /** Quantas vezes a equipe mudou alguma coisa. */
  changes = 0;
  readonly #painted = new Map<string, Uint8Array>();

  constructor(shop: Shop) {
    this.shop = shop;
    this.closures = shop.holidays.map(([date]) => ({ ...ALWAYS, id: `feriado:${date}`, date }));
    this.rotas = shop.team.map(({ id, shifts, breaks }) => ({
      ...ALWAYS,
      professionalId: id,
      shifts,
      breaks,
    }));
  }

  /** Troca os turnos de alguém a partir de agora. */
  changeRota(change: Omit<Rota, keyof Dated>, at: number): void {
    const current = this.rotas.find(
      (rota) => rota.professionalId === change.professionalId && isOn(rota, at),
    );
    if (current) current.until = at;
    this.rotas.push({ ...change, since: at, until: Infinity });
    this.#painted.clear();
    this.changes += 1;
  }

  close(closure: Omit<Closure, keyof Dated>, at: number): void {
    this.closures.push({ ...closure, since: at, until: Infinity });
    this.#painted.clear();
    this.changes += 1;
  }

  reopen(id: string, at: number): void {
    for (const closure of this.closures) if (closure.id === id) closure.until = at;
    this.#painted.clear();
    this.changes += 1;
  }

  block(block: Omit<Block, keyof Dated>, at: number): void {
    this.blocks.push({ ...block, since: at, until: Infinity });
    this.changes += 1;
  }

  unblock(id: string, at: number): void {
    for (const block of this.blocks) if (block.id === id) block.until = at;
    this.changes += 1;
  }

  /** Os turnos que valem para o agendamento `id`, ou para quem ainda vai marcar. */
  #rotaOf(professionalId: string, at: number, id?: string): Rota | undefined {
    const mine = this.rotas.filter((each) => each.professionalId === professionalId);
    const current = mine.findIndex((each) => isOn(each, at));
    return mine.slice(0, current + 1).findLast((each) => !spares(each, id));
  }

  /** Um byte por minuto do dia: 1 se a pessoa trabalha nele, sem olhar bloqueio nem cliente. */
  dayOf(professionalId: string, date: string, at: number, id?: string): Uint8Array {
    const rota = this.#rotaOf(professionalId, at, id);
    const isClosed = this.closures.some(
      (closure) => closure.date === date && isOn(closure, at) && !spares(closure, id),
    );
    const key = `${professionalId} ${date} ${rota?.since} ${isClosed}`;
    const known = this.#painted.get(key);
    if (known) return known;

    const { weekday } = localOf(instantOf(date, 0));
    const day = new Uint8Array(DAY_MINUTES);
    const covers = (intervals: readonly Weekly[], minute: number): boolean =>
      intervals.some(
        (interval) =>
          interval.weekday === weekday && interval.from <= minute && minute < interval.to,
      );
    if (rota && !isClosed) {
      for (let minute = 0; minute < DAY_MINUTES; minute += 1) {
        const works = covers(this.shop.hours, minute) && covers(rota.shifts, minute);
        if (works && !covers(rota.breaks, minute)) day[minute] = 1;
      }
    }
    this.#painted.set(key, day);
    return day;
  }

  /** Se a pessoa trabalha em todos os minutos da faixa. */
  works(professionalId: string, { from, to }: Span, at: number, id?: string): boolean {
    let { date, minute } = localOf(from);
    let day = this.dayOf(professionalId, date, at, id);
    for (let left = Math.ceil((to - from) / MINUTE); left > 0; left -= 1) {
      if (minute === DAY_MINUTES) {
        date = addDays(date, 1);
        day = this.dayOf(professionalId, date, at, id);
        minute = 0;
      }
      if (day[minute] !== 1) return false;
      minute += 1;
    }
    return true;
  }

  blockedBy(professionalId: string, range: Span, at: number, id?: string): Block[] {
    return this.blocks.filter(
      (block) =>
        isOn(block, at) &&
        !spares(block, id) &&
        (block.professionalId ?? professionalId) === professionalId &&
        overlaps(block, range),
    );
  }

  /** Os inícios que a grade do cliente tem no dia: de 15 em 15 a cada volta ao trabalho. */
  gridOf(professionalId: string, date: string, at: number, id?: string): number[] {
    const day = this.dayOf(professionalId, date, at, id);
    const starts: number[] = [];
    let since = -1;
    for (let minute = 0; minute < DAY_MINUTES; minute += 1) {
      if (day[minute] !== 1) since = -1;
      else if (since < 0) since = minute;
      if (since >= 0 && (minute - since) % STEP === 0) starts.push(instantOf(date, minute));
    }
    return starts;
  }

  /**
   * Por que este horário não poderia ter sido marcado em `now`, sem olhar os outros clientes.
   * `rulesAt`: o instante em que se leem os turnos, os dias fechados e os bloqueios.
   */
  problems(
    { id, professionalId, service, at }: Asked,
    who: Who,
    now: number,
    rulesAt = now,
  ): string[] {
    const range = rangeOf(at, service);
    const problems: string[] = [];
    if (!this.professional(professionalId)?.does.has(service.id)) {
      problems.push("com quem não faz o serviço");
    }
    if (!this.works(professionalId, range, rulesAt, id)) problems.push("fora do expediente");
    if (this.blockedBy(professionalId, range, rulesAt, id).length > 0)
      problems.push("em horário bloqueado");
    if (who === "staff") {
      if (at + service.minutes * MINUTE <= now) problems.push("no passado");
      return problems;
    }
    const { date } = localOf(at);
    if (at < now + service.notice * MINUTE) problems.push("sem a antecedência mínima");
    if (daysBetween(localOf(now).date, date) > service.reach) problems.push("longe demais");
    if (!this.gridOf(professionalId, date, rulesAt, id).includes(at))
      problems.push("fora da grade");
    return problems;
  }

  /** Tudo o que um cliente pode marcar no dia, com quem pode atender em cada hora. */
  openings(
    { service, professionalId }: { service: Service; professionalId: string | null },
    date: string,
    now: number,
    busy: readonly Busy[],
    rulesAt = now,
  ): Map<number, string[]> {
    const found = new Map<number, string[]>();
    const today = localOf(now).date;
    if (date < today || daysBetween(today, date) > service.reach) return found;
    // O atendimento mais comprido não passa de um dia, e os vizinhos também contam.
    const around = { from: instantOf(date, -DAY_MINUTES), to: instantOf(date, 2 * DAY_MINUTES) };
    const nearby = busy.filter((each) => overlaps(each, around));
    for (const { id, does } of this.shop.team) {
      if (!does.has(service.id) || (professionalId !== null && professionalId !== id)) continue;
      const theirs = nearby.filter((each) => each.professionalId === id);
      for (const at of this.gridOf(id, date, rulesAt)) {
        const range = rangeOf(at, service);
        if (at < now + service.notice * MINUTE) continue;
        if (theirs.some((each) => overlaps(each, range))) continue;
        if (!this.works(id, range, rulesAt)) continue;
        if (this.blockedBy(id, range, rulesAt).length > 0) continue;
        found.set(at, [...(found.get(at) ?? []), id]);
      }
    }
    return new Map([...found].sort(([a], [b]) => a - b));
  }

  /** Quantos minutos do dia dá para vender. */
  capacityOf(date: string, at: number): number {
    return this.shop.team.reduce(
      (sum, { id }) => sum + this.dayOf(id, date, at).reduce((minutes, on) => minutes + on, 0),
      0,
    );
  }

  /** Quanto do dia da pessoa já está tomado, por cliente ou por bloqueio. */
  busyOn(professionalId: string, date: string, at: number, busy: readonly Busy[]): number {
    const day = { from: instantOf(date, 0), to: instantOf(date, DAY_MINUTES) };
    const taken = [
      ...busy.filter((each) => each.professionalId === professionalId && overlaps(each, day)),
      ...this.blockedBy(professionalId, day, at),
    ];
    const minutes = new Uint8Array(DAY_MINUTES);
    for (const { from, to } of taken) {
      const first = Math.max(0, Math.floor((from - day.from) / MINUTE));
      minutes.fill(1, first, Math.min(DAY_MINUTES, Math.ceil((to - day.from) / MINUTE)));
    }
    return minutes.reduce((sum, minute) => sum + minute, 0);
  }

  professional(id: string): Professional | undefined {
    return this.shop.team.find((each) => each.id === id);
  }
}

export const serviceNamed = (shop: Shop, name: string): Service | undefined =>
  shop.services.find((service) => service.name === name);

export const professionalNamed = (shop: Shop, name: string): Professional | undefined =>
  shop.team.find((professional) => professional.name === name);

/** Os próximos dias em que alguém trabalha. */
export function workingDates(rules: Rules, from: string, days: number, at: number): string[] {
  return datesFrom(from, addDays(from, days)).filter((date) => rules.capacityOf(date, at) > 0);
}
