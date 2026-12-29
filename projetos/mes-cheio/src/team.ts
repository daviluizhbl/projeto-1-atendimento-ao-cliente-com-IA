// A equipe do negócio: atende o telefone, cuida de quem o robô passou, marca quem veio e quem
// faltou, fica doente, fecha no feriado que esqueceu de cadastrar. Tudo pelas funções do painel.

import { listConversations, readConversation } from "@/server/modules/conversations/inbox";
import {
  closeConversation,
  releaseConversation,
  replyToCustomer,
  takeConversation,
} from "@/server/modules/conversations/staff-actions";
import { createClosure, deleteClosure } from "@/server/modules/business/opening-hours";
import type { AppointmentSummary } from "@/server/modules/scheduling/appointments";
import { completeAppointment, markNoShow } from "@/server/modules/scheduling/outcome";
import { searchOpenings } from "@/server/modules/scheduling/search-openings";
import { createTimeBlock, deleteTimeBlock } from "@/server/modules/scheduling/time-blocks";
import { replaceWeeklySchedule } from "@/server/modules/scheduling/weekly-schedule";
import { joinWaitlist } from "@/server/modules/scheduling/waitlist/join";
import { between, pick, type Random } from "../../comum/sorteio.ts";
import { isActive, type Agenda, type Booked } from "./agenda.ts";
import { isSame } from "./beliefs.ts";
import type { Wish } from "./brain.ts";
import type { Desk, Outcome, Slot } from "./desk.ts";
import type { Network } from "./network.ts";
import type { Gather } from "./pace.ts";
import { addDays, clockOf, instantOf, localOf, shortDate } from "./local.ts";
import type { People } from "./people.ts";
import { FROM_TEAM, type Person } from "./person.ts";
import type { Visit } from "./reading.ts";
import type { Record as Log } from "./record.ts";
import { professionalNamed, serviceNamed, type Rules } from "./rules.ts";
import type { Professional, Service, Shop, Weekly } from "./shop.ts";
import { chance, wait } from "./streams.ts";
import { DAY, HOUR, MINUTE, type Timeline } from "./timeline.ts";
import type { Verdicts } from "./verdicts.ts";

interface Setup {
  shop: Shop;
  rules: Rules;
  agenda: Agenda;
  people: People;
  desk: Desk;
  network: Network;
  timeline: Timeline;
  log: Log;
  random: Random;
  wake: () => void;
  verdicts: Verdicts;
  /** Quantas pessoas olham o painel. */
  attendants: number;
  gather: Gather;
}

/** Uma conversa que alguém da equipe já respondeu e ainda não devolveu. */
interface Attended {
  person: Person;
  /** A última mensagem dela que a resposta levou em conta. */
  answered: string | null;
  target: { tenantId: string; conversationId: string; actor: { type: "user"; id: string } };
}

/** Quem é, para um cadastro: o que a conversa já conhece ou o telefone que ditou. */
type Customer = { id: string } | { name: string; phone: string };

const byPhone = ({ name, digits }: Person): Customer => ({ name, phone: `+${digits}` });

const tell = ({ service, professional, at }: Visit): string => {
  const { date, minute } = localOf(at);
  return `${service} com ${professional}, ${shortDate(date)} às ${clockOf(minute)}`;
};

export class Team {
  readonly #setup: Setup;
  /** As conversas que alguém está atendendo agora. */
  readonly #attending = new Set<string>();

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  get #actor() {
    const { shop, random } = this.#setup;
    return { type: "user" as const, id: pick(random, shop.members).id };
  }

  /** Se o negócio está aberto agora. */
  get isOpen(): boolean {
    const { shop, rules, timeline } = this.#setup;
    const { date, minute, weekday } = localOf(timeline.now);
    const isOpen = shop.hours.some(
      (hours) => hours.weekday === weekday && hours.from <= minute && minute < hours.to,
    );
    return isOpen && rules.capacityOf(date, timeline.now) > 0;
  }

  start(): void {
    for (let index = 0; index < this.#setup.attendants; index += 1) this.#keepLooking();
  }

  /** De tempos em tempos, alguém olha o painel. */
  #keepLooking(): void {
    const { timeline, random } = this.#setup;
    timeline.after(wait(random, 3 * MINUTE, 15 * MINUTE), "a equipe olha o painel", async () => {
      if (this.isOpen) await this.#lookAtInbox();
      this.#keepLooking();
    });
  }

  /** O telefone toca. Fora do horário, a pessoa liga de novo quando abrir. */
  answerPhone(person: Person): void {
    const { timeline, random, log } = this.#setup;
    timeline.after(wait(random, 30_000, 5 * MINUTE), "telefone", async () => {
      if (!this.isOpen) {
        timeline.after(HOUR, "tenta ligar de novo", () => this.answerPhone(person));
        return;
      }
      log.count("telefonema");
      const news = await this.#serve(person, byPhone(person));
      log.say({ at: timeline.now, who: person.name, voice: "telefone", text: news });
      person.settle();
    });
  }

  /** Quem chega sem hora marcada: se alguém puder atender agora, senta. */
  async welcome(person: Person, service: Service, now: number): Promise<void> {
    const { log, random } = this.#setup;
    const at = Math.ceil(now / MINUTE) * MINUTE;
    if (await this.bookAt(person, { service, professional: null, at })) {
      log.count("chegou sem hora e foi atendido");
      return;
    }
    log.count("chegou sem hora e não coube");
    // Uns esperam para ver se alguém falta.
    if (!person.hasWhatsapp || !chance(random, 0.4)) return;
    const until = instantOf(addDays(localOf(now).date, 1), 0);
    await this.#putOnWaitlist(person, byPhone(person), service, null, { from: now, until });
  }

  /** Para quem já sabe o horário que quer. Devolve se deu. */
  async bookAt(person: Person, slot: Slot): Promise<boolean> {
    const request = { actor: this.#actor, source: "panel" as const, customer: byPhone(person) };
    return this.#tellOutcome(person, slot, await this.#setup.desk.book(slot, request));
  }

  /** Troca pelo horário que a pessoa pediu. Devolve se deu. */
  async moveTo(person: Person, row: Booked, slot: Slot): Promise<boolean> {
    const { desk, agenda } = this.#setup;
    const gone = agenda.visitOf(row);
    return this.#tellOutcome(person, slot, await desk.reschedule(row, slot, this.#actor), gone);
  }

  #tellOutcome(
    person: Person,
    { service }: Slot,
    outcome: Outcome<AppointmentSummary>,
    gone?: Visit,
  ): boolean {
    if ("refused" in outcome) return false;
    const { log, timeline } = this.#setup;
    const { professional, startsAt } = outcome.done;
    const at = startsAt.getTime();
    const gained = { service: service.name, professional: professional.name, at };
    person.hear({ gone, gained });
    const text = `Marcado pela equipe: ${tell(gained)}.`;
    log.say({ at: timeline.now, who: person.name, voice: "telefone", text });
    return true;
  }

  /** Perdeu o horário por pouco: fica esperando por ele, ou por um colado. */
  async waitFor(person: Person, { service, professional, at }: Slot): Promise<void> {
    const window = { from: at - 30 * MINUTE, until: at + service.minutes * MINUTE + 30 * MINUTE };
    await this.#putOnWaitlist(person, byPhone(person), service, professional, window);
  }

  async #lookAtInbox(): Promise<void> {
    const { shop, timeline, random } = this.#setup;
    const waiting = await listConversations(shop.id, { status: "waiting_human" });
    for (const { id } of waiting.slice(0, 3)) {
      if (this.#attending.has(id)) continue;
      this.#attending.add(id);
      const actor = this.#actor;
      const taken = await this.#setup.desk.attempt("staff", () =>
        takeConversation({ tenantId: shop.id, conversationId: id, actor }),
      );
      if ("refused" in taken) continue;
      timeline.after(wait(random, 30_000, 4 * MINUTE), "a equipe responde", () =>
        this.#respond(id, actor),
      );
    }
  }

  async #respond(conversationId: string, actor: { type: "user"; id: string }): Promise<void> {
    const { shop, people, timeline, random, log, desk } = this.#setup;
    const seen = await readConversation(shop.id, conversationId);
    const person = await people.ofCustomer(seen.customer.id);
    if (!person) throw new Error("Uma conversa sem ninguém do outro lado.");
    const news = await this.#serve(person, { id: seen.customer.id });
    const target = { tenantId: shop.id, conversationId, actor };
    const text = `${FROM_TEAM} ${news}`;
    person.isAttended = true;
    const { lastReceivedId } = seen;
    const [key, now] = [desk.key("responder"), desk.now];
    const sent = await desk.attempt(
      "staff",
      () => replyToCustomer({ ...target, lastReceivedId, text }, key, now),
      String,
    );
    if ("refused" in sent) {
      if (sent.refused.code === "unseen_message") {
        // Ela escreveu enquanto a resposta era digitada: ler antes de mandar.
        timeline.after(wait(random, 10_000, MINUTE), "a equipe lê de novo", () =>
          this.#respond(conversationId, actor),
        );
        return;
      }
      log.say({ at: timeline.now, who: person.name, voice: "telefone", text: news });
    }
    person.settle();
    this.#finishLater(wait(random, MINUTE, 20 * MINUTE), {
      person,
      answered: lastReceivedId,
      target,
    });
  }

  #finishLater(delay: number, open: Attended): void {
    this.#setup.timeline.after(delay, "a equipe encerra", () => this.#finish(open));
  }

  /** Devolve ao robô ou encerra, a não ser que ela tenha escrito de novo e queira alguma coisa. */
  async #finish(open: Attended): Promise<void> {
    const { shop, random, desk } = this.#setup;
    const { person, answered } = open;
    const { conversationId, actor } = open.target;
    const { lastReceivedId } = await readConversation(shop.id, conversationId);
    if (lastReceivedId !== answered && person.mind.goal !== null) {
      return this.#respond(conversationId, actor);
    }
    const target = { ...open.target, lastReceivedId };
    const finished = await desk.attempt("staff", () =>
      chance(random, 0.6) ? releaseConversation(target, desk.now) : closeConversation(target),
    );
    if ("refused" in finished) return this.#finishLater(MINUTE, open);
    person.isAttended = false;
    this.#attending.delete(conversationId);
  }

  /**
   * Uma resposta do robô não chegou, e o painel mostra: antes de tudo, a equipe conta o que já está
   * marcado. Nulo se não havia nada a contar.
   */
  async #tellMissed(person: Person): Promise<string | null> {
    const { network, people, agenda, timeline, log } = this.#setup;
    if (network.missedSince(person) === null) return null;
    network.forgive(person);
    log.count("a equipe contou o que a mensagem perdida dizia");
    const customers = await people.customersOf(person);
    const visits = agenda.upcomingOf(customers, timeline.now).map((row) => agenda.visitOf(row));
    const known = person.mind.visits;
    person.mind.visits = visits.sort((a, b) => a.at - b.at);
    const news = visits.filter((visit) => !known.some((each) => isSame(each, visit)));
    return news.length > 0 ? `Já está marcado: ${news.map(tell).join("; ")}.` : null;
  }

  /** Resolve o que a pessoa quer e devolve o que dizer a ela. */
  async #serve(person: Person, customer: Customer): Promise<string> {
    const missed = await this.#tellMissed(person);
    if (missed) return missed;
    const { goal } = person.mind;
    switch (goal?.kind) {
      case "book":
        return this.#bookFor(person, customer, goal.service, goal.professional, goal.wish);
      case "reschedule":
      case "cancel": {
        const row = await this.#find(person, goal.visit);
        if (!row) return "Não achei esse horário. Já está tudo certo por aqui.";
        if (goal.kind === "cancel") return this.#cancelFor(person, row);
        return this.#moveFor(person, row, goal.wish);
      }
      case "complain":
        return "Sentimos muito por isso. O responsável vai ligar para você hoje.";
      case "ask":
        return "Os preços, o endereço e as formas de pagamento estão no nosso perfil.";
      case "stop":
      case "resume":
      case undefined:
        return "Tudo certo por aqui. Se precisar, é só escrever.";
    }
  }

  async #find(person: Person, visit: Visit): Promise<Booked | null> {
    const { agenda, people } = this.#setup;
    const customers = await people.customersOf(person);
    const mine = [...agenda.rows.values()].filter(
      (row) => isActive(row) && customers.includes(row.customerId),
    );
    return mine.find((row) => isSame(agenda.visitOf(row), visit)) ?? null;
  }

  #firstDayOf({ date }: Wish): string {
    const today = localOf(this.#setup.timeline.now).date;
    return date && date > today ? date : today;
  }

  /** O livre mais perto do que ela queria, ou nulo se não há nada em uma semana. */
  async #choose(
    service: Service,
    professional: Professional | null,
    wish: Wish,
  ): Promise<{ at: number; professional: Professional } | null> {
    const { shop, random, desk } = this.#setup;
    const from = this.#firstDayOf(wish);
    const openings = await searchOpenings(
      shop.id,
      {
        serviceId: service.id,
        professionalId: professional?.id ?? null,
        bookedBy: "staff",
        from,
        to: addDays(from, 7),
      },
      desk.now,
    );
    if (openings.length === 0) return null;
    const wanted = instantOf(from, wish.minute ?? 15 * 60);
    const distance = ({ startsAt }: { startsAt: Date }) => Math.abs(startsAt.getTime() - wanted);
    const opening = openings.reduce((best, each) =>
      distance(each) < distance(best) ? each : best,
    );
    const host = shop.team.find(({ id }) => id === opening.professionalIds[0]);
    // De vez em quando a equipe encaixa em um minuto quebrado, e pode não caber.
    const nudge = chance(random, 0.15) ? between(random, -10, 10) * MINUTE : 0;
    return host ? { at: opening.startsAt.getTime() + nudge, professional: host } : null;
  }

  async #bookFor(
    person: Person,
    customer: Customer,
    service: Service,
    professional: Professional | null,
    wish: Wish,
    attempts = 0,
  ): Promise<string> {
    const { desk } = this.#setup;
    const slot = await this.#choose(service, professional, wish);
    const from = this.#firstDayOf(wish);
    const wait = (days: number): Promise<string> => {
      const window = { from: instantOf(from, 0), until: instantOf(addDays(from, days), 0) };
      return this.#putOnWaitlist(person, customer, service, professional, window);
    };
    if (!slot) return wait(7);
    // Uns fazem questão do dia, mesmo cheio.
    const isOtherDay = localOf(slot.at).date !== from;
    if (isOtherDay && attempts === 0 && chance(this.#setup.random, 0.5)) return wait(1);
    const booked = await desk.book(
      { service, ...slot },
      { actor: this.#actor, source: "panel", customer },
    );
    if ("refused" in booked) {
      if (attempts >= 5) return "Hoje não consegui encaixar. Tente de novo amanhã, por favor.";
      return this.#bookFor(person, customer, service, professional, wish, attempts + 1);
    }
    const visit = { service: service.name, professional: slot.professional.name, at: slot.at };
    person.hear({ gained: visit });
    return `Marquei para você: ${tell(visit)}.`;
  }

  async #putOnWaitlist(
    person: Person,
    customer: Customer,
    service: Service,
    professional: Professional | null,
    { from, until }: { from: number; until: number },
  ): Promise<string> {
    const { shop, timeline, desk } = this.#setup;
    const [key, now] = [desk.key("esperar"), desk.now];
    const waiting = {
      tenantId: shop.id,
      actor: this.#actor,
      serviceId: service.id,
      professionalId: professional?.id ?? null,
      from: new Date(Math.max(from, timeline.now)),
      until: new Date(until),
      customer,
    };
    const joined = await desk.attempt("staff", () => joinWaitlist(waiting, key, now));
    if ("refused" in joined) return `Está tudo cheio por aqui. ${joined.refused.publicMessage}`;
    this.#setup.log.count("entrou na lista de espera");
    return `Está tudo cheio, mas ${person.name} já está na lista de espera.`;
  }

  async #cancelFor(person: Person, row: Booked): Promise<string> {
    const { desk, agenda } = this.#setup;
    const visit = agenda.visitOf(row);
    const cancelled = await desk.cancel(row, this.#actor);
    if ("refused" in cancelled) return cancelled.refused.publicMessage;
    person.hear({ gone: visit });
    return `Cancelei: ${tell(visit)}.`;
  }

  async #moveFor(person: Person, row: Booked, wish: Wish): Promise<string> {
    const gone = this.#setup.agenda.visitOf(row);
    const moved = await this.#move(row, wish);
    if ("reason" in moved) return `Deixei como estava. ${moved.reason}`;
    person.hear({ gone, gained: moved });
    return `Mudei para ${tell(moved)}.`;
  }

  /** Passa para o livre mais perto do desejado. Quem conta à pessoa é quem chama, ou o robô. */
  async #move(row: Booked, wish: Wish): Promise<Visit | { reason: string }> {
    const { desk, agenda, shop } = this.#setup;
    const old = agenda.visitOf(row);
    const [service, professional] = [
      serviceNamed(shop, old.service),
      professionalNamed(shop, old.professional),
    ];
    if (!service || !professional) throw new Error("Um horário de um serviço que não existe.");
    const slot = await this.#choose(service, professional, wish);
    if (!slot) return { reason: "Não há outro horário esta semana." };
    const moved = await desk.reschedule(row, { service, ...slot }, this.#actor);
    if ("refused" in moved) return { reason: moved.refused.publicMessage };
    return { service: service.name, professional: slot.professional.name, at: slot.at };
  }

  /** Chamado a cada horário marcado: no fim dele, alguém diz se a pessoa veio. */
  expectVisit({ id }: Booked): void {
    const { agenda, timeline, random } = this.#setup;
    const row = agenda.rows.get(id);
    if (!row) return;
    // Quem falta é marcado logo; quem vem, quando sobra tempo.
    const isMissing = chance(random, 0.07);
    const at = isMissing
      ? row.startsAt + between(random, 10, 20) * MINUTE
      : row.endsAt + between(random, -5, 40) * MINUTE;
    if (chance(random, 0.1)) return;
    timeline.at(at, "a equipe marca quem veio", async () => {
      const current = agenda.rows.get(id);
      if (current && isActive(current)) await this.#record(current, isMissing);
    });
  }

  async #record({ id, startsAt }: Booked, isMissing: boolean): Promise<void> {
    const { shop, desk, timeline, random } = this.#setup;
    const change = {
      tenantId: shop.id,
      appointmentId: id,
      actor: this.#actor,
      authorize: () => {},
    };
    if (isMissing) {
      const marked = await desk.attempt("staff", () => markNoShow(change, desk.now));
      // Às vezes a pessoa só estava atrasada.
      if ("done" in marked && chance(random, 0.15)) {
        timeline.after(10 * MINUTE, "a pessoa chegou atrasada", async () => {
          await desk.attempt("staff", () => completeAppointment(change, desk.now));
        });
      }
      return;
    }
    // Acabou antes: o que sobra volta para a agenda.
    const isEarly = chance(random, 0.15) && timeline.now - startsAt > 10 * MINUTE;
    const endedAt = isEarly ? new Date(timeline.now - between(random, 0, 5) * MINUTE) : null;
    await desk.attempt("staff", () => completeAppointment({ ...change, endedAt }, desk.now));
  }

  /** Alguém não vai poder atender. Devolve o ID do bloqueio, ou nulo se não deu. */
  async block(
    professional: Professional | null,
    from: number,
    to: number,
    reason: string,
  ): Promise<string | null> {
    const { shop, rules, desk, log } = this.#setup;
    const [key, now] = [desk.key("bloquear"), desk.now];
    const wanted = {
      tenantId: shop.id,
      actor: this.#actor,
      professionalId: professional?.id ?? null,
      startsAt: new Date(from),
      endsAt: new Date(to),
      reason,
    };
    const outcome = await desk.attempt(
      "staff",
      () => createTimeBlock(wanted, key, now),
      ({ block }) => block.id,
    );
    if ("refused" in outcome) return null;
    const { block, affected } = outcome.done;
    const ids = affected.map(({ id }) => id);
    rules.block(
      { id: block.id, professionalId: professional?.id ?? null, from, to, affected: new Set(ids) },
      now.getTime(),
    );
    log.count("bloqueio");
    await this.#checkAffected(
      ids,
      (row) =>
        (professional?.id ?? row.professionalId) === row.professionalId &&
        row.blockedFrom < to &&
        from < row.blockedUntil,
    );
    this.#treat(ids);
    return block.id;
  }

  async unblock(id: string): Promise<void> {
    const { shop, rules, desk } = this.#setup;
    const outcome = await desk.attempt("staff", () =>
      deleteTimeBlock(shop.id, id, this.#actor, () => {}, desk.now),
    );
    if ("done" in outcome) rules.unblock(id, desk.now.getTime());
  }

  /** O dia em que ninguém lembrou que era feriado. Devolve o ID, ou nulo se não deu. */
  async closeOn(date: string, name: string): Promise<string | null> {
    const { shop, rules, desk, log } = this.#setup;
    const outcome = await desk.attempt("staff", () =>
      createClosure(
        shop.id,
        { date, kind: "holiday", name },
        this.#actor,
        desk.key("fechar"),
        desk.now,
      ),
    );
    if ("refused" in outcome) return null;
    const { closure, affected } = outcome.done;
    const ids = affected.map(({ id }) => id);
    rules.close({ id: closure.id, date, affected: new Set(ids) }, desk.now.getTime());
    log.count("dia fechado de última hora");
    const [opens, closes] = [instantOf(date, 0), instantOf(addDays(date, 1), 0)];
    await this.#checkAffected(ids, (row) => row.blockedFrom < closes && opens < row.blockedUntil);
    this.#treat(ids);
    return closure.id;
  }

  /** Não era feriado: o dia volta a abrir. */
  async reopen(id: string): Promise<void> {
    const { shop, rules, desk } = this.#setup;
    const outcome = await desk.attempt("staff", () =>
      deleteClosure(shop.id, id, this.#actor, desk.now),
    );
    if ("done" in outcome) rules.reopen(id, desk.now.getTime());
  }

  /** Muda os turnos de alguém. */
  async changeShifts(
    professional: Professional,
    shifts: Weekly[],
    breaks: Weekly[],
  ): Promise<void> {
    const { shop, rules, desk, log } = this.#setup;
    const minutes = ({ weekday, from, to }: Weekly) => ({
      weekday,
      startMinute: from,
      endMinute: to,
    });
    const outcome = await desk.attempt("staff", () =>
      replaceWeeklySchedule(
        shop.id,
        professional.id,
        {
          shifts: shifts.map(minutes),
          breaks: breaks.map((pause) => ({ ...minutes(pause), label: null })),
        },
        this.#actor,
        desk.now,
      ),
    );
    if ("refused" in outcome) return;
    const ids = outcome.done.affected.map(({ id }) => id);
    rules.changeRota(
      { professionalId: professional.id, shifts, breaks, affected: new Set(ids) },
      desk.now.getTime(),
    );
    log.count("mudança de turno");
    const { now } = this.#setup.timeline;
    await this.#checkAffected(ids, (row) => {
      const occupied = { from: row.blockedFrom, to: row.blockedUntil };
      const isTheirs = row.professionalId === professional.id && row.startsAt > now;
      return isTheirs && !rules.works(professional.id, occupied, now);
    });
    this.#treat(ids);
  }

  /** A lista de atingidos é a mesma que se tira da agenda. */
  #checkAffected(ids: readonly string[], isAffected: (row: Booked) => boolean): Promise<void> {
    const { agenda, log, timeline, verdicts } = this.#setup;
    return verdicts.soon(() => {
      const expected = [...agenda.rows.values()].filter((row) => isActive(row) && isAffected(row));
      const missing = expected.filter(({ id }) => !ids.includes(id));
      const extra = ids.filter((id) => {
        const row = agenda.rows.get(id);
        // Quem saiu da agenda neste instante ainda estava nela quando a lista foi feita.
        const hasJustLeft = row && !isActive(row) && (row.closedAt ?? 0) >= timeline.now;
        return !hasJustLeft && !expected.some((each) => each.id === id);
      });
      if (missing.length + extra.length === 0) return;
      const detail = `faltaram ${missing.length} e sobraram ${extra.length}`;
      log.report({ at: timeline.now, level: "broken", rule: "lista de atingidos errada", detail });
    });
  }

  /** Trata com quem ficou no caminho: liga e remarca, ou muda sozinha e confia no aviso do robô. */
  #treat(ids: readonly string[]): void {
    const { agenda, people, timeline, random, log, desk } = this.#setup;
    ids.forEach((id, index) => {
      // Um ou outro é atendido assim mesmo.
      if (chance(random, 0.15)) return;
      timeline.after(
        (index + 1) * wait(random, 2 * MINUTE, 6 * MINUTE),
        "trata um atingido",
        async () => {
          const row = agenda.rows.get(id);
          if (!row || !isActive(row) || row.startsAt < timeline.now) return;
          const person = await people.ofCustomer(row.customerId);
          if (!person) throw new Error("Um horário sem dono.");
          const wish = {
            date: addDays(localOf(row.startsAt).date, 1),
            minute: localOf(row.startsAt).minute,
          };
          const reliesOnNotice = person.hasWhatsapp && chance(random, 0.5);
          if (!reliesOnNotice) {
            const news = await this.#moveFor(person, row, wish);
            log.say({ at: timeline.now, who: person.name, voice: "telefone", text: news });
            return;
          }
          log.count("atingido avisado só pelo WhatsApp");
          if (chance(random, 0.5)) await desk.cancel(row, this.#actor);
          else await this.#move(row, wish);
        },
      );
    });
  }

  /** O que dá errado em uma semana: gente doente, compromisso, manutenção. */
  planWeek(): void {
    const { shop, timeline, random, rules, gather } = this.#setup;
    const { now } = timeline;
    const sick = pick(random, shop.team);
    const sickAt = now + between(random, 1, 5) * DAY + 8 * HOUR;
    timeline.at(gather(sickAt, now), "alguém adoece", async () => {
      const { date } = localOf(timeline.now);
      await this.block(sick, timeline.now, instantOf(date, 24 * 60), "Doente");
    });
    for (let index = 0; index < 2; index += 1) {
      const professional = pick(random, shop.team);
      const plannedAt = now + between(random, 1, 6 * 24) * HOUR;
      timeline.at(gather(plannedAt, now), "compromisso", async () => {
        const date = addDays(localOf(timeline.now).date, between(random, 1, 4));
        const from = instantOf(date, between(random, 36, 68) * 15);
        await this.block(
          professional,
          from,
          from + between(random, 2, 6) * 15 * MINUTE,
          "Compromisso",
        );
      });
    }
    timeline.after(between(random, 2, 6) * DAY + 10 * HOUR, "desmarcou o compromisso", async () => {
      const future = rules.blocks.filter(
        ({ from, until }) => from > timeline.now && until > timeline.now,
      );
      const [block] = future;
      if (block) await this.unblock(block.id);
    });
    timeline.at(now + 7 * DAY, "semana nova", () => this.planWeek());
  }
}
