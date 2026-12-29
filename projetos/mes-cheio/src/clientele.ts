// A clientela: quem são as pessoas, quando querem alguma coisa e por onde pedem. A procura é
// medida pela agenda: o negócio de agenda cheia recebe mais pedidos do que cabem.

import { actorOf, mustOwn, type Visitor } from "@/server/modules/public-page/visitor";
import { searchMoves } from "@/server/modules/scheduling/appointment-details";
import { listUpcomingAppointments } from "@/server/modules/scheduling/appointments";
import type { Opening } from "@/server/modules/scheduling/openings";
import { searchOpenings } from "@/server/modules/scheduling/search-openings";
import { between, pick, type Random } from "../../comum/sorteio.ts";
import { isActive, type Agenda, type Booked } from "./agenda.ts";
import type { Goal, Wish } from "./brain.ts";
import type { Desk } from "./desk.ts";
import { addDays, clockOf, instantOf, localOf, shortDate } from "./local.ts";
import type { Gather, Pace } from "./pace.ts";
import type { Page } from "./page.ts";
import type { People } from "./people.ts";
import { Person, type Surroundings } from "./person.ts";
import type { Visit } from "./reading.ts";
import type { Record as Log } from "./record.ts";
import { stamp } from "./record.ts";
import { LATEST, professionalNamed, serviceNamed, type Rules } from "./rules.ts";
import type { Professional, Service, Shop } from "./shop.ts";
import { chance, streamOf, wait } from "./streams.ts";
import type { Team } from "./team.ts";
import { HOUR, MINUTE, SECOND, type Timeline } from "./timeline.ts";
import type { Verdicts } from "./verdicts.ts";

const FIRST = [
  "Ana",
  "Bia",
  "Caetano",
  "Davi",
  "Elisa",
  "Fábio",
  "Gabriela",
  "Hugo",
  "Ísis",
  "João",
  "Karina",
  "Luan",
  "Mariana",
  "Nara",
  "Osmar",
  "Paula",
  "Quitéria",
  "Renan",
  "Sofia",
  "Túlio",
  "Ursula",
  "Vitor",
  "Wesley",
  "Yara",
  "Zeca",
];
const LAST = [
  "Aguiar",
  "Barros",
  "Cunha",
  "Duarte",
  "Esteves",
  "Freitas",
  "Guedes",
  "Holanda",
  "Junqueira",
  "Lacerda",
  "Moura",
  "Neves",
  "Oliveira",
  "Pontes",
  "Queiroz",
  "Ribas",
  "Sampaio",
  "Teles",
  "Uchoa",
  "Vasques",
];
/** Vezes por mês que cada pessoa aparece, em média. */
const VISITS = 2;
/** A que horas as pessoas lembram de marcar: mais no almoço e à noite. */
const HOURS = [0, 0, 0, 0, 0, 0, 1, 2, 4, 5, 6, 7, 9, 8, 6, 5, 5, 6, 8, 9, 8, 7, 4, 2];

type Channel = "whatsapp" | "phone" | "page" | "walk-in";

interface Setup {
  shop: Shop;
  rules: Rules;
  agenda: Agenda;
  people: People;
  desk: Desk;
  page: Page;
  team: Team;
  timeline: Timeline;
  log: Log;
  seed: number;
  surroundings: Surroundings;
  /** Depois disto, ninguém tem ideia nova. */
  until: number;
  verdicts: Verdicts;
  pace: Pace;
  gather: Gather;
}

export class Clientele {
  readonly #setup: Setup;
  readonly #random: Random;

  constructor(setup: Setup) {
    this.#setup = setup;
    this.#random = streamOf(setup.seed, "clientela");
  }

  /** Cria as pessoas e marca os pedidos de cada dia. */
  start(): void {
    const { rules, timeline, shop, pace } = this.#setup;
    const { date } = localOf(timeline.now);
    const week = Array.from({ length: 7 }, (_, index) =>
      rules.capacityOf(addDays(date, index), timeline.now),
    );
    const weights = shop.services.map((service) => this.#popularity(service));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const minutes = shop.services.reduce(
      (sum, { minutes: length, before, after }, index) =>
        sum + ((weights[index] ?? 0) / total) * (length + before + after),
      0,
    );
    const demand = shop.demand * pace.demand;
    const perWeek = (week.reduce((sum, each) => sum + each, 0) * demand) / minutes;
    this.#createPeople(Math.ceil((perWeek * 4.3) / VISITS));
    this.#planDay(perWeek / 7);
  }

  /** O barato e rápido sai mais. */
  #popularity = ({ cents }: Service): number => 1 / Math.sqrt(cents);

  #createPeople(count: number): void {
    const { people, seed, surroundings } = this.#setup;
    const names = FIRST.flatMap((first) => LAST.map((last) => `${first} ${last}`));
    for (let index = 0; index < count; index += 1) {
      const random = streamOf(seed, `pessoa ${index}`);
      const number = String(80_000_000 + index * 1_237);
      const area = pick(random, ["11", "11", "11", "21", "31", "81"]);
      const person = new Person(
        {
          name: `${names[(index * 37) % names.length]}${index >= names.length ? ` ${index}` : ""}`,
          digits: `55${area}9${number}`,
          metaDigits: chance(random, 0.4) ? `55${area}${number}` : `55${area}9${number}`,
          userId: `BR.${10_000_000 + index}`,
          hidesNumber: chance(random, 0.06),
          hasWhatsapp: chance(random, 0.95),
          traits: {
            numbers: pick(random, [0, 0.5, 0.9, 1]),
            direct: random(),
            polite: random(),
            fickle: pick(random, [0, 0, 0.05, 0.15]),
            ignores: pick(random, [0, 0.2, 0.9]),
          },
        },
        surroundings,
        random,
      );
      people.all.push(person);
      surroundings.network.add(person);
    }
  }

  #planDay(perDay: number): void {
    const { timeline, until, gather } = this.#setup;
    const { now } = timeline;
    const random = this.#random;
    const count = Math.floor(perDay * (0.7 + random() * 0.6) + random());
    const { date } = localOf(now);
    for (let index = 0; index < count; index += 1) {
      const second = between(random, 0, 59) * SECOND;
      const at = instantOf(date, this.#hour() * 60 + between(random, 0, 59)) + second;
      if (at >= now && at < until) {
        timeline.at(gather(at, now), "alguém quer marcar", () => this.#wantBooking());
      }
    }
    for (const [name, wish] of this.#extras) {
      const at = instantOf(date, between(random, 9 * 60, 21 * 60));
      if (at >= now && at < until) timeline.at(gather(at, now), name, wish);
    }
    const tomorrow = instantOf(addDays(date, 1), 0);
    if (tomorrow < until) timeline.at(tomorrow, "dia novo", () => this.#planDay(perDay));
  }

  #hour(): number {
    const total = HOURS.reduce((sum, weight) => sum + weight, 0);
    let left = this.#random() * total;
    return Math.max(
      0,
      HOURS.findIndex((weight) => (left -= weight) < 0),
    );
  }

  /** O que não é marcar, uma vez por dia cada. */
  #extras: [name: string, wish: () => void][] = [
    [
      "alguém tem uma dúvida",
      () =>
        this.#anyone()?.want({
          kind: "ask",
          about: pick(this.#random, ["price", "hours", "address", "payment"]),
          then: null,
        }),
    ],
    [
      "alguém reclama",
      () => chance(this.#random, 0.4) && this.#anyone()?.want({ kind: "complain" }),
    ],
    [
      "alguém não quer mais lembretes",
      () =>
        chance(this.#random, 0.5) &&
        this.#anyone((each) => each.mind.visits.length > 0 && !each.mind.optedOut)?.want({
          kind: "stop",
        }),
    ],
    [
      "alguém volta a querer lembretes",
      () =>
        chance(this.#random, 0.5) &&
        this.#anyone(({ mind }) => mind.optedOut)?.want({ kind: "resume" }),
    ],
  ];

  /** Alguém à toa, com WhatsApp. */
  #anyone(isRight: (person: Person) => boolean = () => true): Person | undefined {
    const free = this.#setup.people.all.filter(
      (person) => person.hasWhatsapp && !person.isBusy && isRight(person),
    );
    return free.length > 0 ? pick(this.#random, free) : undefined;
  }

  async #wantBooking(): Promise<void> {
    const { people, team, timeline, log } = this.#setup;
    const random = this.#random;
    const free = people.all.filter((person) => !person.isBusy);
    if (free.length === 0) return;
    const person = pick(random, free);
    const service = this.#pickService();
    const able = this.#setup.shop.team.filter(({ does }) => does.has(service.id));
    const professional = chance(random, 0.45) ? pick(random, able) : null;
    const goal: Goal = { kind: "book", service, professional, wish: this.#wish() };
    const channel = this.#channelOf(person);
    log.count(`quis marcar: ${channel}`);
    switch (channel) {
      case "whatsapp":
        person.want(
          chance(random, 0.08)
            ? { kind: "ask", about: pick(random, ["price", "hours"]), then: goal }
            : goal,
        );
        return;
      case "phone":
        person.phoneIn(goal);
        return;
      case "page":
        return this.#visitPage(person, service, professional, goal.wish);
      case "walk-in":
        if (team.isOpen) await team.welcome(person, service, timeline.now);
    }
  }

  #pickService(): Service {
    const { services } = this.#setup.shop;
    let left = this.#random() * services.reduce((sum, each) => sum + this.#popularity(each), 0);
    return (
      services.find((each) => (left -= this.#popularity(each)) < 0) ?? pick(this.#random, services)
    );
  }

  #channelOf({ hasWhatsapp }: Person): Channel {
    const mood = this.#random();
    if (mood < 0.68) return hasWhatsapp ? "whatsapp" : "phone";
    if (mood < 0.78) return "phone";
    if (mood < 0.93) return "page";
    return "walk-in";
  }

  #wish(): Wish {
    const { timeline, rules } = this.#setup;
    const random = this.#random;
    const today = localOf(timeline.now).date;
    const mood = random();
    const ahead =
      mood < 0.25
        ? between(random, 0, 1)
        : mood < 0.7
          ? between(random, 2, 7)
          : mood < 0.95
            ? between(random, 8, 14)
            : between(random, 15, 40);
    let date = addDays(today, ahead);
    // Quase todo mundo sabe em que dias o negócio abre.
    for (let tries = 0; tries < 7 && rules.capacityOf(date, timeline.now) === 0; tries += 1) {
      if (chance(random, 0.1)) break;
      date = addDays(date, 1);
    }
    const { hours } = this.#setup.shop;
    const { weekday } = localOf(instantOf(date, 0));
    const open = hours.filter((each) => each.weekday === weekday);
    const { from, to } = open.length > 0 ? pick(random, open) : { from: 9 * 60, to: 18 * 60 };
    // Um ou outro pede uma hora em que está fechado.
    const isOutside = chance(random, 0.05);
    const minute = isOutside
      ? 30 * between(random, 2, 47)
      : from + 30 * between(random, 0, Math.floor((to - from) / 30) - 1);
    return {
      date: chance(random, 0.9) ? date : null,
      minute: chance(random, 0.75) ? minute : null,
    };
  }

  /** Marca sozinha pela página pública: olha os livres, escolhe um e confirma. */
  async #visitPage(
    person: Person,
    service: Service,
    professional: Professional | null,
    wish: Wish,
  ): Promise<void> {
    const { shop, timeline, desk, page, log, verdicts } = this.#setup;
    const today = localOf(timeline.now).date;
    const date = wish.date ?? addDays(today, 1);
    const choice = { serviceId: service.id, professionalId: professional?.id ?? null };
    const openings = await searchOpenings(
      shop.id,
      { ...choice, bookedBy: "customer", from: date, to: addDays(date, 6) },
      desk.now,
    );
    await verdicts.ifQuiet("os horários da página", () =>
      this.#comparePage(service, professional, date, openings),
    );
    const chosen = nearest(openings, instantOf(date, wish.minute ?? 14 * 60));
    if (!chosen) {
      log.count("página sem horário");
      return;
    }
    const book = async (visitor: Visitor): Promise<void> => {
      const booked = await desk.book(
        { service, professional, at: chosen.startsAt.getTime() },
        {
          actor: actorOf(visitor),
          source: "public_page",
          customer: { name: person.name, phone: visitor.phone },
        },
      );
      if ("refused" in booked) {
        log.count("a página recusou, e a pessoa desistiu");
        return;
      }
      const { professional: host, startsAt } = booked.done;
      const visit = { service: service.name, professional: host.name, at: startsAt.getTime() };
      person.hear({ gained: visit });
      log.say({
        at: timeline.now,
        who: person.name,
        voice: "página",
        text: `Marcado: ${tell(visit)}`,
      });
    };
    timeline.after(wait(this.#random, 20 * SECOND, 5 * MINUTE), "confirma na página", async () => {
      if (!person.isBusy) await page.enter(person, book);
    });
  }

  /** A página mostra exatamente os horários que a conta independente dá. */
  #comparePage(
    service: Service,
    professional: Professional | null,
    date: string,
    shown: readonly Opening[],
  ): void {
    const { rules, agenda, timeline, log } = this.#setup;
    const busy = agenda.busy();
    const search = { service, professionalId: professional?.id ?? null };
    const right = Array.from({ length: 7 }, (_, index) => addDays(date, index)).flatMap((each) => [
      ...rules.openings(search, each, timeline.now, busy, LATEST),
    ]);
    const asText = (at: number, ids: readonly string[]) =>
      `${stamp(at)} ${[...ids].sort().join(" ")}`;
    const [mine, theirs] = [
      right.map(([at, ids]) => asText(at, ids)),
      shown.map(({ startsAt, professionalIds }) => asText(startsAt.getTime(), professionalIds)),
    ];
    log.count("página conferida");
    const missing = mine.filter((each) => !theirs.includes(each));
    const extra = theirs.filter((each) => !mine.includes(each));
    if (missing.length + extra.length === 0) return;
    const detail = `${service.name}: faltam ${missing.slice(0, 3).join("; ")}, sobram ${extra.slice(0, 3).join("; ")}`;
    log.report({ at: timeline.now, level: "broken", rule: "horários da página errados", detail });
  }

  /** Chamado a cada horário marcado: uma parte muda de ideia antes de chegar o dia. */
  async expectChange({ id }: Booked): Promise<void> {
    const { agenda, people, page, timeline, gather } = this.#setup;
    const random = this.#random;
    const row = agenda.rows.get(id);
    if (!row || !chance(random, 0.2)) return;
    const { now } = timeline;
    const lead = row.startsAt - now;
    if (lead < 2 * HOUR) return;
    const at = gather(now + HOUR + random() * (lead - HOUR), now + HOUR, row.startsAt);
    const isCancelling = chance(random, 0.45);
    timeline.at(at, "muda de ideia", async () => {
      const current = agenda.rows.get(id);
      const person = await people.ofCustomer(row.customerId);
      if (!current || !isActive(current) || !person || person.isBusy) return;
      const visit = agenda.visitOf(current);
      const { date } = localOf(current.startsAt);
      const wish = {
        date: addDays(date, pick(random, [0, 1, 1, 2, 3, 7])),
        minute: this.#wish().minute,
      };
      const goal: Goal = isCancelling
        ? { kind: "cancel", visit }
        : { kind: "reschedule", visit, wish };
      const mood = random();
      if (mood < 0.15) {
        await page.enter(person, (visitor) => this.#changeOnPage(person, id, goal, visitor));
      } else if (mood < 0.3 || !person.hasWhatsapp) person.phoneIn(goal);
      else person.want(goal);
    });
  }

  /** "Meus horários": o que a página mostra a quem entrou é o que está na agenda. */
  async #seesOwn(person: Person, { customerId }: Visitor, row: Booked): Promise<boolean> {
    const { shop, desk, log, timeline, agenda, verdicts } = this.#setup;
    const shown = customerId ? await listUpcomingAppointments(shop.id, customerId, desk.now) : [];
    const seen = shown.map(({ id }) => id);
    await verdicts.ifQuiet('"Meus horários"', () => {
      const mine = customerId ? agenda.upcomingOf([customerId], timeline.now) : [];
      const right = mine.map(({ id }) => id).sort();
      if (String(seen.toSorted()) === String(right)) return;
      const rule = '"Meus horários" não mostra o que está na agenda';
      const detail = `mostrou ${seen.length}, e são ${right.length}`;
      log.report({ at: timeline.now, level: "broken", rule, detail, who: person.name });
    });
    if (seen.includes(row.id)) return true;
    log.report({
      at: timeline.now,
      level: "odd",
      rule: "a página não mostra um horário que a pessoa sabe que tem",
      detail: tell(agenda.visitOf(row)),
      who: person.name,
    });
    return false;
  }

  /** Cancela ou troca pela página, em "Meus horários". */
  async #changeOnPage(person: Person, id: string, goal: Goal, visitor: Visitor): Promise<void> {
    const { shop, desk, log, timeline, agenda } = this.#setup;
    const row = agenda.rows.get(id);
    // O código demora, e nesse meio-tempo ela pode ter resolvido de outro jeito.
    if (!row || !isActive(row) || row.startsAt <= timeline.now || person.isBusy) return;
    if (!(await this.#seesOwn(person, visitor, row))) {
      person.phoneIn(goal);
      return;
    }
    const [actor, authorize] = [actorOf(visitor), mustOwn(visitor)];
    const visit = agenda.visitOf(row);
    if (goal.kind === "cancel") {
      const cancelled = await desk.cancel(row, actor, authorize);
      if ("refused" in cancelled) return;
      person.hear({ gone: visit });
      log.say({
        at: timeline.now,
        who: person.name,
        voice: "página",
        text: `Cancelado: ${tell(visit)}`,
      });
      return;
    }
    if (goal.kind !== "reschedule" || !goal.wish.date) return;
    const [from, wanted] = [goal.wish.date, instantOf(goal.wish.date, goal.wish.minute ?? 14 * 60)];
    const target = { tenantId: shop.id, appointmentId: row.id, authorize };
    const openings = await searchMoves(
      target,
      { bookedBy: "customer", from, to: addDays(from, 6) },
      desk.now,
    );
    const chosen = nearest(openings, wanted);
    const service = serviceNamed(shop, visit.service);
    const professional = professionalNamed(shop, visit.professional);
    if (!chosen || !service || !professional) return;
    const moved = await desk.reschedule(
      row,
      { service, professional, at: chosen.startsAt.getTime() },
      actor,
      authorize,
    );
    if ("refused" in moved) return;
    const now = { ...visit, at: chosen.startsAt.getTime() };
    person.hear({ gone: visit, gained: now });
    log.say({
      at: timeline.now,
      who: person.name,
      voice: "página",
      text: `Remarcado: ${tell(now)}`,
    });
  }
}

const nearest = (openings: readonly Opening[], wanted: number): Opening | undefined => {
  const distance = ({ startsAt }: Opening) => Math.abs(startsAt.getTime() - wanted);
  return openings.reduce<Opening | undefined>(
    (best, each) => (best === undefined || distance(each) < distance(best) ? each : best),
    undefined,
  );
};

const tell = ({ service, professional, at }: Visit): string => {
  const { date, minute } = localOf(at);
  return `${service} com ${professional}, ${shortDate(date)} às ${clockOf(minute)}`;
};
