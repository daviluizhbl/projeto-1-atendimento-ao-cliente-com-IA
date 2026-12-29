// Confere o que o robô acabou de dizer: os dias, os horários, os preços e o resumo. A cada frase, a
// conta é refeita do zero com as regras do negócio e a agenda daquele instante.

import { z } from "zod";
import type { Agenda, Booked } from "./agenda.ts";
import type { Admin } from "./database.ts";
import { addDays, datesFrom, localOf } from "./local.ts";
import type { People } from "./people.ts";
import { centsOf, read, type Change, type Choice, type Saying, type Visit } from "./reading.ts";
import { type Record as Log, stamp } from "./record.ts";
import { LATEST, type Rules } from "./rules.ts";
import { CHANGE_NOTICE, type Service, type Shop } from "./shop.ts";
import { MINUTE, type Timeline } from "./timeline.ts";

const SHOWN_DAYS = 7;
const SHOWN_TIMES = 8;
const SHOWN_NEAREST = 5;
const DAYS_AHEAD = 14;
const MAX_LIST = 20;

/** Do estado da conversa, só o que diz de que horário se fala. */
const stateSchema = z.object({
  plan: z
    .object({
      goal: z.string(),
      appointmentId: z.string().optional(),
      serviceId: z.string().optional(),
      professionalId: z.string().nullable().optional(),
    })
    .optional(),
});

/** O que se procura: o serviço, com quem, e o horário que vai sair do lugar. */
interface Search {
  service: Service;
  professionalId: string | null;
  moving: Booked | null;
}

interface Setup {
  admin: Admin;
  shop: Shop;
  rules: Rules;
  agenda: Agenda;
  people: People;
  timeline: Timeline;
  log: Log;
}

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);

const valuesOf = <Value>(choices: readonly Choice<Value>[]): Value[] =>
  choices.map(({ value }) => value);

export class Promises {
  readonly #setup: Setup;
  #who = "";

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  /** Lê o que o robô escreveu agora nesta conversa. */
  async check(conversationId: string): Promise<void> {
    const { admin, shop, timeline, people, log } = this.#setup;
    const replies = await admin.message.findMany({
      where: {
        tenantId: shop.id,
        conversationId,
        direction: "outbound",
        createdAt: new Date(timeline.now),
      },
      select: { body: true },
    });
    if (replies.length === 0) return;
    const { state, customerId } = await admin.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { state: true, customerId: true },
    });
    this.#who = (await people.ofCustomer(customerId))?.name ?? "";
    const search = this.#searchOf(stateSchema.parse(state).plan);
    for (const { body } of replies) {
      for (const saying of read(body ?? "", timeline.now)) {
        log.count(`o robô disse: ${saying.kind}`);
        this.#checkOne(saying, search, customerId);
      }
    }
  }

  #complain(rule: string, detail: string): void {
    const { log, timeline } = this.#setup;
    log.report({ at: timeline.now, level: "broken", rule, detail, who: this.#who });
  }

  #expect<Value>(
    rule: string,
    said: readonly Value[],
    right: readonly Value[],
    tell: (value: Value) => string,
  ): void {
    if (sameList(said, right)) return;
    this.#complain(
      rule,
      `disse ${said.map(tell).join(", ")}; o certo é ${right.map(tell).join(", ")}`,
    );
  }

  #searchOf(plan: z.infer<typeof stateSchema>["plan"]): Search | null {
    const { shop, agenda } = this.#setup;
    if (!plan) return null;
    const moving = (plan.appointmentId && agenda.rows.get(plan.appointmentId)) || null;
    const serviceId = moving?.serviceId ?? plan.serviceId;
    // Quem tem um serviço só nem é perguntado.
    const service = shop.services.find(({ id }) => id === serviceId);
    if (!service) return null;
    const isSamePerson = moving !== null && plan.professionalId === undefined;
    const professionalId = isSamePerson ? moving.professionalId : (plan.professionalId ?? null);
    return { service, professionalId, moving };
  }

  /** Os inícios livres do dia, com quem atende em cada um. */
  #openingsOn({ service, professionalId, moving }: Search, date: string): Map<number, string[]> {
    const { rules, agenda, timeline } = this.#setup;
    const busy = agenda.busy(moving?.id);
    const search = { service, professionalId };
    const openings = rules.openings(search, date, timeline.now, busy, LATEST);
    if (!moving) return openings;
    // Ficar onde já está não é uma opção.
    const others = (openings.get(moving.startsAt) ?? []).filter(
      (id) => id !== moving.professionalId,
    );
    if (others.length > 0) openings.set(moving.startsAt, others);
    else openings.delete(moving.startsAt);
    return openings;
  }

  #datesWithRoom(search: Search, from: string, to: string): string[] {
    return datesFrom(from, to).filter((date) => this.#openingsOn(search, date).size > 0);
  }

  #checkOne(saying: Saying, search: Search | null, customerId: string): void {
    const { shop, agenda, timeline } = this.#setup;
    const { kind } = saying;
    if (kind === "services") {
      const right = [...shop.services].sort(byName).slice(0, MAX_LIST);
      const said = valuesOf(saying.choices).map(describe);
      this.#expect("lista de serviços errada", said, right.map(describe), String);
    }
    if (kind === "answer") this.#checkPrices(saying);
    if (kind === "which" || kind === "paths") {
      const upcoming = agenda
        .upcomingOf([customerId], timeline.now)
        .sort((a, b) => a.startsAt - b.startsAt || (a.id < b.id ? -1 : 1));
      if (kind === "paths") this.#checkRefusal(saying.intro, upcoming);
      else this.#checkVisits(valuesOf(saying.choices), upcoming);
    }
    if (!search) return;
    if (kind === "professionals") {
      const able = shop.team.filter(({ does }) => does.has(search.service.id)).sort(byName);
      const right = [null, ...able.map(({ name }) => name)];
      this.#expect("lista de quem atende errada", valuesOf(saying.choices), right, String);
    }
    if (kind === "days") this.#checkDays(search, valuesOf(saying.choices), saying.fullDate);
    if (kind === "nothing") this.#checkDays(search, [], saying.fullDate);
    if (kind === "times") {
      const free = [...this.#openingsOn(search, saying.date).keys()];
      const right = free.length <= SHOWN_TIMES ? free : spread(free);
      this.#expect("lista de horários errada", valuesOf(saying.choices), right, stamp);
    }
    if (kind === "nearest") this.#checkNearest(search, saying.wanted, valuesOf(saying.choices));
    if (kind === "summary") this.#checkSummary(saying.change, search);
  }

  #checkVisits(said: readonly Visit[], upcoming: readonly Booked[]): void {
    const right = upcoming
      .slice(0, MAX_LIST)
      .map((row) => tellVisit(this.#setup.agenda.visitOf(row)));
    this.#expect("lista de horários da pessoa errada", said.map(tellVisit), right, String);
  }

  /** Os dias com vaga nas duas semanas seguintes, e o que ele disse estar cheio. */
  #checkDays(search: Search, said: readonly string[], fullDate: string | null): void {
    const today = localOf(this.#setup.timeline.now).date;
    const right = this.#datesWithRoom(search, today, addDays(today, DAYS_AHEAD));
    this.#expect("lista de dias errada", said, right.slice(0, SHOWN_DAYS), String);
    if (fullDate === null) return;
    const free = [...this.#openingsOn(search, fullDate).keys()];
    if (free.length === 0) return;
    this.#complain("disse que o dia está cheio, e não está", free.map(stamp).join(", "));
  }

  #checkNearest(search: Search, wanted: number, said: readonly number[]): void {
    const { date } = localOf(wanted);
    const around = datesFrom(addDays(date, -7), addDays(date, 7));
    const free = around.flatMap((each) => [...this.#openingsOn(search, each).keys()]);
    if (free.includes(wanted)) this.#complain("disse que não há vaga, e há", stamp(wanted));
    const right = free
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted) || a - b)
      .slice(0, SHOWN_NEAREST)
      .sort((a, b) => a - b);
    this.#expect("horários mais próximos errados", said, right, stamp);
  }

  #checkSummary(change: Change, search: Search): void {
    const { rules, agenda } = this.#setup;
    if (change.kind === "cancel") {
      const { moving } = search;
      const isTheirs =
        moving !== null && tellVisit(agenda.visitOf(moving)) === tellVisit(change.visit);
      if (!isTheirs) this.#complain("ofereceu cancelar outro horário", tellVisit(change.visit));
      return;
    }
    const { at, professional } = change.kind === "book" ? change.visit : change.to;
    const { date } = localOf(at);
    const able = this.#openingsOn(search, date).get(at) ?? [];
    const host = rules.shop.team.find(({ name }) => name === professional);
    if (!host || !able.includes(host.id)) {
      this.#complain("ofereceu um horário ocupado", `${professional}, ${stamp(at)}`);
      return;
    }
    // Quando tanto faz, o trabalho vai para quem tem o dia mais vazio.
    const busy = agenda.busy(search.moving?.id);
    const loadOf = (id: string) => rules.busyOn(id, date, LATEST, busy);
    const emptiest = Math.min(...able.map(loadOf));
    if (loadOf(host.id) > emptiest) {
      this.#complain("não escolheu quem tem o dia mais vazio", `${professional}, ${stamp(at)}`);
    }
  }

  #checkRefusal(intro: string, upcoming: readonly Booked[]): void {
    const { timeline } = this.#setup;
    if (intro === "Você não tem horário marcado por aqui." && upcoming.length > 0) {
      this.#complain("disse que a pessoa não tem horário, e ela tem", `${upcoming.length}`);
    }
    const isTooLate = /já passou\. Fale com o estabelecimento/.test(intro);
    const limit = timeline.now + CHANGE_NOTICE * MINUTE;
    if (isTooLate && upcoming.every(({ startsAt }) => startsAt >= limit)) {
      this.#complain("disse que passou do prazo, e não passou", `${upcoming.length} horários`);
    }
  }

  #checkPrices({ about, text }: Extract<Saying, { kind: "answer" }>): void {
    if (about !== "price") return;
    const right = [...this.#setup.shop.services].sort(byName).slice(0, MAX_LIST).map(describe);
    const said = text
      .split("\n")
      .slice(1)
      .map((line) => {
        const [, name = line, price = "", minutes = ""] =
          /^(.+): (.+), (\d+) min$/.exec(line) ?? [];
        return describe({ name, cents: centsOf(price), minutes: Number(minutes) });
      });
    this.#expect("tabela de preços errada", said, right, String);
  }
}

const describe = ({ name, cents, minutes }: { name: string; cents: number; minutes: number }) =>
  `${name} (${cents}, ${minutes} min)`;

const alphabet = new Intl.Collator("pt-BR");
const byName = (a: { name: string }, b: { name: string }): number =>
  alphabet.compare(a.name, b.name);

const tellVisit = ({ service, professional, at }: Visit): string =>
  `${service} com ${professional}, ${stamp(at)}`;

/** Oito espalhados pelo dia, com o primeiro e o último. */
const spread = (times: readonly number[]): number[] => {
  const picks = Array.from({ length: SHOWN_TIMES }, (_, index) =>
    Math.round((index * (times.length - 1)) / (SHOWN_TIMES - 1)),
  );
  return times.filter((_, index) => picks.includes(index));
};
