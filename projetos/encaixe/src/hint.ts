import { broken, isAbout, type Clue, type Place, type Places, type Puzzle } from "./puzzle.ts";
import {
  easiestExclusion,
  look,
  placed,
  refute,
  simpleSteps,
  type Dead,
  type Refutation,
  type Step,
  type View,
} from "./reason.ts";
import { samePlace } from "./search.ts";
import {
  capital,
  clock,
  complaint,
  demand,
  orderAt,
  placeName,
  pronoun,
  staffAt,
  the,
} from "./words.ts";

/** Uma dica: o próximo passo e por que ele é o certo. */
export interface Hint {
  order: number;
  /** Para onde vai. Nulo quando a dica é tirar o pedido de onde está. */
  at: Place | null;
  text: string;
  /** Os lugares descartados, um por linha. */
  reasons: string[];
}

function dead(puzzle: Puzzle, why: Dead): string {
  return why.kind === "order"
    ? `${the(orderAt(puzzle, why.order))} fica sem lugar`
    : `ninguém cabe ${placeName(puzzle, why.cell)}`;
}

/** "Às 10h com o Bruno não dá: a Bia vai para as 9h com o Diego e o Caio fica sem lugar." */
function told(puzzle: Puzzle, { at, forced, dead: why }: Refutation): string {
  const moves = forced.map(
    ({ order, at: to }) =>
      `${the(orderAt(puzzle, order))} vai para as ${placeName(puzzle, to).replace("às ", "")}`,
  );
  const story = moves.length ? `${moves.join(", ")} e ${dead(puzzle, why)}` : dead(puzzle, why);
  return `${capital(placeName(puzzle, at))} não dá: ${story}.`;
}

type Bond = Extract<Clue, { other: number }>;

const either = (words: string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ou ${words.at(-1)}`;

/** "às 9h com a Carla ou às 10h com a Elis ou o Bruno", dizendo cada horário uma vez só. */
function anyOf(puzzle: Puzzle, places: Place[]): string {
  const slots = [...new Set(places.map(({ slot }) => slot))].sort((a, b) => a - b);
  return either(
    slots.map((slot) => {
      const columns = places.filter((at) => at.slot === slot).map(({ column }) => column);
      return `às ${clock(puzzle, slot)} com ${either(columns.map((column) => the(staffAt(puzzle, column))))}`;
    }),
  );
}

/** O que se sabe de quem ainda não tem lugar, e que limita o outro. Vazio se não ajuda. */
function limits(
  { puzzle, options }: View,
  partner: number,
  isPartnerFirst: boolean | null,
): string {
  const who = capital(the(orderAt(puzzle, partner)));
  const places = options[partner] ?? [];
  const slots = places.map(({ slot }) => slot);
  const size = puzzle.orders[partner]?.size ?? 0;
  if (isPartnerFirst)
    return `${who} não termina antes das ${clock(puzzle, Math.min(...slots) + size)}.`;
  if (isPartnerFirst === false)
    return `${who} não começa depois das ${clock(puzzle, Math.max(...slots))}.`;
  if (places.length > 3) return "";
  return `${who} só cabe ${anyOf(puzzle, places)}.`;
}

/** As combinações com quem ainda não tem lugar que ajudaram a fechar a conta. */
function reminders(view: View, { order }: Step): string[] {
  const { puzzle, places } = view;
  const bonds = puzzle.orders.flatMap(({ clues }, from) =>
    clues
      .filter((clue): clue is Bond => isAbout(clue))
      .filter(
        ({ other }) => (from === order && !places[other]) || (other === order && !places[from]),
      )
      .map((clue) => ({ clue, from })),
  );
  return bonds.map(({ clue, from }) => {
    const isMine = from === order;
    const isOrdered = clue.kind === "after" || clue.kind === "before";
    const isPartnerFirst = isOrdered ? (clue.kind === "after") === isMine : null;
    const said = isMine
      ? `${capital(pronoun(orderAt(puzzle, order)))} ${demand(puzzle, clue)}.`
      : complaint(puzzle, from, clue);
    return `${said} ${limits(view, isMine ? clue.other : from, isPartnerFirst)}`.trim();
  });
}

function easy(view: View, step: Step): Hint {
  const { puzzle } = view;
  const who = orderAt(puzzle, step.order);
  const { order, at } = step;
  const text =
    step.kind === "only-place"
      ? `${capital(the(who))} só cabe em um lugar: ${placeName(puzzle, at)}.`
      : `${capital(placeName(puzzle, step.cell))}, só ${the(who)} cabe${samePlace(step.cell, at) ? "" : `, começando ${placeName(puzzle, at).replace(/ com .*/, "")}`}.`;
  return { order, at, text, reasons: reminders(view, step) };
}

/** O que está no lugar errado, e por quê. */
function mistake(puzzle: Puzzle, places: Places, solution: Place[]): Hint | null {
  const isWrong = (order: number) => !!places[order] && !samePlace(places[order], solution[order]);
  const wrong = puzzle.orders.map((_order, order) => order).filter(isWrong);
  const [first] = wrong;
  if (first === undefined) return null;
  // Quem foi contrariado às claras vem antes de quem só trava os outros.
  const order = wrong.find((each) => broken(puzzle, places, each).length > 0) ?? first;
  const at = places[order] as Place;
  const text = `${capital(the(orderAt(puzzle, order)))} não pode ficar ${placeName(puzzle, at)}.`;
  const [clue] = broken(puzzle, places, order);
  if (clue) return { order, at: null, text, reasons: [complaint(puzzle, order, clue)] };
  const right = places.map((place, index) => (isWrong(index) ? null : place));
  const proof = refute(look(puzzle, right), order, at);
  return { order, at: null, text, reasons: proof ? [told(puzzle, proof)] : [] };
}

/** O próximo passo com o que está na agenda agora. Nulo quando não falta nada. */
export function hintFor(puzzle: Puzzle, places: Places, solution: Place[]): Hint | null {
  const wrong = mistake(puzzle, places, solution);
  if (wrong) return wrong;
  const view = look(puzzle, places);
  const [step] = simpleSteps(view);
  if (step) return easy(view, step);
  const exclusion = easiestExclusion(view);
  if (exclusion) {
    const { order, at, ruledOut } = exclusion;
    const who = orderAt(puzzle, order);
    return {
      ...{ order, at },
      text: `${capital(the(who))} fica ${placeName(puzzle, at)}: qualquer outro lugar trava a agenda.`,
      reasons: ruledOut.map((each) => told(puzzle, each)),
    };
  }
  // Os jogos publicados nunca chegam aqui: todos se resolvem sem adivinhar.
  const order = places.findIndex((place) => place === null);
  const at = solution[order];
  if (!at) return null;
  return {
    ...{ order, at, reasons: [] },
    text: `${capital(the(orderAt(puzzle, order)))} fica ${placeName(puzzle, at)}.`,
  };
}

/** A agenda com a dica aplicada. */
export const applied = (places: Places, { order, at }: Hint): Places => placed(places, order, at);
