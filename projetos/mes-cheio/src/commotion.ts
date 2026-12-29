// Na hora do aperto, a equipe também mexe em tudo: bloqueia e desbloqueia, fecha um dia e reabre,
// muda o turno e volta atrás. É quando uma lista de atingidos erraria e uma trava faltaria.

import { between, pick, type Random } from "../../comum/sorteio.ts";
import { addDays, instantOf, localOf } from "./local.ts";
import { rushOf } from "./pace.ts";
import type { Shop, Weekly } from "./shop.ts";
import { chance } from "./streams.ts";
import type { Team } from "./team.ts";
import { MINUTE, SECOND, type Timeline } from "./timeline.ts";

interface Setup {
  team: Team;
  shop: Shop;
  timeline: Timeline;
  random: Random;
  /** Quanto dura o aperto. */
  burst: number;
  until: number;
}

const BLOCKS = 6;

export function planCommotion(setup: Setup): void {
  const { shop, timeline, burst, random, until } = setup;
  const { date } = localOf(timeline.now);
  const start = rushOf(shop, timeline.now);
  const during = (label: string, run: () => Promise<void>): void => {
    const at = start + Math.floor(random() * burst);
    if (at > timeline.now && at < until) timeline.at(at, label, run);
  };
  for (let index = 0; index < BLOCKS; index += 1) {
    during("bloqueia no aperto", () => blockForAWhile(setup));
  }
  during("fecha um dia no aperto", () => closeForAWhile(setup));
  during("muda um turno no aperto", () => changeForAWhile(setup));
  const tomorrow = instantOf(addDays(date, 1), 0);
  if (tomorrow < until) timeline.at(tomorrow, "a confusão de amanhã", () => planCommotion(setup));
}

const soon = (random: Random): number => between(random, 20, 150) * SECOND;

/** Algumas horas dos dias mais disputados, de uma pessoa ou de todas. */
async function blockForAWhile({ team, shop, timeline, random }: Setup): Promise<void> {
  const date = addDays(localOf(timeline.now).date, between(random, 1, 4));
  const from = instantOf(date, between(random, 36, 68) * 15);
  const professional = chance(random, 0.15) ? null : pick(random, shop.team);
  const to = from + between(random, 2, 8) * 15 * MINUTE;
  const id = await team.block(professional, from, to, "Imprevisto");
  if (id && chance(random, 0.7)) {
    timeline.after(soon(random), "desbloqueia", () => team.unblock(id));
  }
}

async function closeForAWhile({ team, timeline, random }: Setup): Promise<void> {
  const date = addDays(localOf(timeline.now).date, between(random, 2, 6));
  const id = await team.closeOn(date, "Reforma");
  if (id) timeline.after(soon(random), "reabre o dia", () => team.reopen(id));
}

/** Entra uma hora mais tarde, e logo volta atrás. */
async function changeForAWhile({ team, shop, timeline, random }: Setup): Promise<void> {
  const professional = pick(random, shop.team);
  const { shifts, breaks } = professional;
  const later = ({ from, to, weekday }: Weekly): Weekly => ({ weekday, from: from + 60, to });
  await team.changeShifts(
    professional,
    shifts.map((shift) => (shift.from === 0 ? shift : later(shift))),
    breaks,
  );
  timeline.after(soon(random), "volta o turno", () =>
    team.changeShifts(professional, shifts, breaks),
  );
}
