// A disputa: várias pessoas querem o mesmo horário e confirmam no mesmo instante, cada uma por um
// caminho, o robô, a página, o telefone, e até quem está remarcando. Um lugar é de um só. Quem
// perde por pouco às vezes espera, e quem levou às vezes desiste: é aí que a lista de espera anda.

import { actorOf } from "@/server/modules/public-page/visitor";
import { between, pick, shuffled, type Random } from "../../comum/sorteio.ts";
import { isActive, isOccupying, type Agenda, type Booked } from "./agenda.ts";
import type { Goal } from "./brain.ts";
import type { Desk, Slot } from "./desk.ts";
import { addDays, instantOf, localOf } from "./local.ts";
import type { Gather } from "./pace.ts";
import type { Page } from "./page.ts";
import type { People } from "./people.ts";
import type { Person } from "./person.ts";
import type { Record as Log } from "./record.ts";
import type { Rules } from "./rules.ts";
import type { Shop } from "./shop.ts";
import { chance, wait } from "./streams.ts";
import type { Team } from "./team.ts";
import { DAY, MINUTE, SECOND, type Timeline } from "./timeline.ts";

interface Setup {
  shop: Shop;
  rules: Rules;
  agenda: Agenda;
  people: People;
  page: Page;
  desk: Desk;
  team: Team;
  timeline: Timeline;
  log: Log;
  random: Random;
  perDay: number;
  gather: Gather;
  until: number;
}

type Way = "chat" | "page" | "phone" | "move";

const CROWD: readonly Way[] = ["chat", "chat", "chat", "page", "page", "phone", "phone", "move"];
/** Com quanta antecedência cada um começa, para estar com o dedo no botão na hora. */
const WARM_UP = 5 * MINUTE;
/** Entre o primeiro e o último a confirmar. */
const SPREAD = 2 * SECOND;

export function planScrambles(setup: Setup): void {
  const { timeline, random, perDay, gather, until } = setup;
  if (perDay === 0) return;
  const { now } = timeline;
  const { date } = localOf(now);
  for (let index = 0; index < perDay; index += 1) {
    const at = gather(instantOf(date, between(random, 10 * 60, 20 * 60)), now + WARM_UP);
    if (at < now + WARM_UP || at >= until) continue;
    timeline.at(at - WARM_UP, "uma disputa começa", () => gatherCrowd(setup, at));
  }
  const tomorrow = instantOf(addDays(date, 1), 0);
  if (tomorrow < until) timeline.at(tomorrow, "as disputas de amanhã", () => planScrambles(setup));
}

/** Escolhe o horário da discórdia e chama cada um pelo caminho dele. */
async function gatherCrowd(setup: Setup, at: number): Promise<void> {
  const { people, team, random, log, timeline } = setup;
  const target = pickSlot(setup);
  if (!target) return;
  log.count("disputa pelo mesmo horário");
  const free = shuffled(
    random,
    people.all.filter((person) => !person.isBusy && person.hasWhatsapp),
  );
  for (const [index, way] of CROWD.entries()) {
    const person = free[index];
    if (!person) break;
    const slot = vary(setup, target);
    const act = (label: string, ask: () => Promise<boolean>): void => {
      timeline.at(at + between(random, 0, SPREAD), `disputa: ${label}`, async () => {
        const hasWon = await ask();
        log.count(`disputa: pedido por ${label}`);
        if (hasWon) log.count(`disputa: ${label} levou`);
        // Uns ligam e pedem para entrar na lista de espera.
        else if (chance(random, 0.5)) await team.waitFor(person, slot);
      });
    };
    switch (way) {
      case "chat":
        confirmByChat(setup, person, slot, at);
        break;
      case "page":
        await enterPage(setup, person, slot, (ask) => act("página", ask));
        break;
      case "phone":
        act("telefone", () => team.bookAt(person, slot));
        break;
      case "move":
        act("troca", () => moveSomeone(setup, slot));
    }
  }
  const givesUpAt = at + wait(random, 3 * MINUTE, 40 * MINUTE);
  timeline.at(givesUpAt, "quem levou desiste", () => giveUp(setup, target));
}

/** Um horário livre dos próximos dias, com alguém certo. */
function pickSlot({ shop, rules, agenda, timeline, random }: Setup): Slot | null {
  const { now } = timeline;
  for (let tries = 0; tries < 10; tries += 1) {
    const service = pick(random, shop.services);
    const professional = pick(
      random,
      shop.team.filter(({ does }) => does.has(service.id)),
    );
    const date = addDays(localOf(now).date, between(random, 1, 4));
    const search = { service, professionalId: professional.id };
    const openings = [...rules.openings(search, date, now + DAY / 4, agenda.busy()).keys()];
    if (openings.length > 0) return { service, professional, at: pick(random, openings) };
  }
  return null;
}

/** Nem todos querem exatamente o mesmo: uns, um pouco antes ou depois; outros, com qualquer um. */
function vary({ rules, agenda, timeline, random }: Setup, target: Slot): Slot {
  const professional = chance(random, 0.25) ? null : target.professional;
  if (chance(random, 0.6)) return { ...target, professional };
  const search = { service: target.service, professionalId: professional?.id ?? null };
  const { date } = localOf(target.at);
  const near = [
    ...rules.openings(search, date, timeline.now + DAY / 4, agenda.busy()).keys(),
  ].filter((at) => Math.abs(at - target.at) <= 45 * MINUTE);
  return { ...target, professional, at: near.length > 0 ? pick(random, near) : target.at };
}

/** Pede tudo de uma vez ao robô e segura o "sim" até a hora. */
function confirmByChat({ log }: Setup, person: Person, slot: Slot, at: number): void {
  const { date, minute } = localOf(slot.at);
  const { service, professional } = slot;
  // A mensagem leva um instante para chegar.
  person.confirmsAt = at - SECOND;
  const isAsking = person.want({ kind: "book", service, professional, wish: { date, minute } });
  if (isAsking) log.count("disputa: conversa com o robô");
}

/** Entra na página antes, com o código e tudo, e deixa a confirmação para a hora. */
async function enterPage(
  { page, desk, log, timeline }: Setup,
  person: Person,
  slot: Slot,
  confirm: (run: () => Promise<boolean>) => void,
): Promise<void> {
  await page.enter(person, async (visitor) => {
    confirm(async () => {
      const booked = await desk.book(slot, {
        actor: actorOf(visitor),
        source: "public_page",
        customer: { name: person.name, phone: visitor.phone },
      });
      if ("refused" in booked) return false;
      const { professional, startsAt } = booked.done;
      const at = startsAt.getTime();
      const visit = { service: slot.service.name, professional: professional.name, at };
      person.hear({ gained: visit });
      const text = `Marcado na disputa: ${visit.service} com ${visit.professional}`;
      log.say({ at: timeline.now, who: person.name, voice: "página", text });
      return true;
    });
  });
}

/** Quem já tem outro horário do mesmo serviço também quer este. */
async function moveSomeone(setup: Setup, slot: Slot): Promise<boolean> {
  const { agenda, people, team, timeline, random } = setup;
  const isMovable = (row: Booked): boolean =>
    isActive(row) && row.serviceId === slot.service.id && row.startsAt > timeline.now + DAY / 4;
  const movable = [...agenda.rows.values()].filter(isMovable);
  if (movable.length === 0) return false;
  const row = pick(random, movable);
  const person = await people.ofCustomer(row.customerId);
  return person !== null && team.moveTo(person, row, slot);
}

/** Metade das vezes, quem levou o horário muda de ideia, e ele volta para a agenda. */
async function giveUp({ agenda, people, random, log }: Setup, { professional, at }: Slot) {
  const row = [...agenda.rows.values()].find(
    (each) =>
      isOccupying(each) &&
      isActive(each) &&
      each.professionalId === professional?.id &&
      each.blockedFrom <= at &&
      at < each.blockedUntil,
  );
  if (!row || !chance(random, 0.5)) return;
  const person = await people.ofCustomer(row.customerId);
  const goal: Goal = { kind: "cancel", visit: agenda.visitOf(row) };
  const hasGivenUp = person?.hasWhatsapp ? person.want(goal) : person?.phoneIn(goal);
  if (hasGivenUp) log.count("disputa: quem levou desistiu");
}
