import { grid, holds, isAbout, type Place, type Places, type Puzzle } from "./puzzle.ts";

// Resolver como gente resolve: olhar o que só cabe em um lugar e, quando isso acaba, testar um
// lugar de cabeça até ver que não dá. Serve para medir a dificuldade e para explicar as dicas.
//
// A medida segue Pelánek, "Difficulty Rating of Sudoku Puzzles" (arXiv 1403.7373): soma quantos
// passos simples são precisos para descartar os lugares errados, e olha quantas saídas há a cada
// momento. Lá, as duas juntas acompanharam o tempo das pessoas com correlação de 0,74 a 0,88.

/** Tudo que se sabe com o que está na agenda agora. */
export interface View {
  puzzle: Puzzle;
  places: Places;
  /** Os lugares em que cada pedido ainda pode ficar. Vazio para quem já tem o seu. */
  options: Place[][];
  /** As meias horas livres. */
  free: Place[];
}

/** Os lugares livres em que o pedido atende ao que ele disse e ao que disseram dele. */
function visible(puzzle: Puzzle, places: Places, order: number, cells: ReturnType<typeof grid>) {
  const { size = 0, clues = [] } = puzzle.orders[order] ?? {};
  const found: Place[] = [];
  for (const [column, slots] of cells.entries()) {
    for (let slot = 0; slot + size <= slots.length; slot += 1) {
      const at = { column, slot };
      let isFree = true;
      for (let each = slot; each < slot + size; each += 1) isFree &&= slots[each] === null;
      if (isFree && clues.every((clue) => holds(puzzle, places, order, clue, at))) found.push(at);
    }
  }
  return found.filter((at) => agreesWithPlaced(puzzle, places, order, at));
}

/** Se quem já tem lugar, e disse algo deste pedido, continua atendido com ele em `at`. */
function agreesWithPlaced(puzzle: Puzzle, places: Places, order: number, at: Place): boolean {
  return puzzle.orders.every(({ clues }, other) => {
    const theirs = places[other];
    if (!theirs || other === order) return true;
    return clues.every((clue) => {
      if (!isAbout(clue) || clue.other !== order) return true;
      const withMe = places.map((place, index) => (index === order ? at : place));
      return holds(puzzle, withMe, other, clue, theirs);
    });
  });
}

/** Se os dois pedidos podem ficar nesses lugares ao mesmo tempo. */
function agree(puzzle: Puzzle, a: number, atA: Place, b: number, atB: Place): boolean {
  const [sizeA, sizeB] = [puzzle.orders[a]?.size ?? 0, puzzle.orders[b]?.size ?? 0];
  const overlap =
    atA.column === atB.column && atA.slot < atB.slot + sizeB && atB.slot < atA.slot + sizeA;
  if (overlap) return false;
  const places = puzzle.orders.map((_order, index) =>
    index === a ? atA : index === b ? atB : null,
  );
  return [
    [a, atA],
    [b, atB],
  ].every(([order, at]) =>
    (puzzle.orders[order as number]?.clues ?? []).every((clue) =>
      holds(puzzle, places, order as number, clue, at as Place),
    ),
  );
}

/** Os pares de pedidos em que um falou do outro. */
const pairsOf = ({ orders }: Puzzle): [number, number][] =>
  orders.flatMap(({ clues }, order) =>
    clues.flatMap((clue): [number, number][] => (isAbout(clue) ? [[order, clue.other]] : [])),
  );

export function look(puzzle: Puzzle, places: Places): View {
  const cells = grid(puzzle, places);
  const seen = puzzle.orders.map((_order, order) =>
    places[order] ? [] : visible(puzzle, places, order, cells),
  );
  // "Depois da Ana" já tira o começo do dia, mesmo com a Ana ainda fora da agenda.
  const options = seen.map((mine) => mine);
  for (const [a, b] of pairsOf(puzzle)) {
    if (places[a] || places[b]) continue;
    const [allA, allB] = [seen[a] ?? [], seen[b] ?? []];
    options[a] = (options[a] ?? []).filter((at) =>
      allB.some((other) => agree(puzzle, a, at, b, other)),
    );
    options[b] = (options[b] ?? []).filter((at) =>
      allA.some((other) => agree(puzzle, a, other, b, at)),
    );
  }
  const free = cells.flatMap((slots, column) =>
    slots.flatMap((cell, slot) => (cell === null ? [{ column, slot }] : [])),
  );
  return { puzzle, places, options, free };
}

/** Por que as coisas chegaram a um beco: alguém sem lugar, ou meia hora que ninguém preenche. */
export type Dead = { kind: "order"; order: number } | { kind: "cell"; cell: Place };

const covers = (at: Place, size: number, cell: Place): boolean =>
  at.column === cell.column && at.slot <= cell.slot && cell.slot < at.slot + size;

/** Quem ainda pode ocupar uma meia hora, e começando onde. */
const takersOf = ({ puzzle, options }: View, cell: Place): { order: number; at: Place }[] =>
  options.flatMap((places, order) =>
    places
      .filter((at) => covers(at, puzzle.orders[order]?.size ?? 0, cell))
      .map((at) => ({ order, at })),
  );

export function deadEnd(view: View): Dead | null {
  const order = view.options.findIndex((places, index) => !view.places[index] && !places.length);
  if (order !== -1) return { kind: "order", order };
  const cell = view.free.find((each) => takersOf(view, each).length === 0);
  return cell ? { kind: "cell", cell } : null;
}

/** Um passo que não pede imaginação: alguém com um lugar só, ou um lugar com um candidato só. */
export type Step = { order: number; at: Place } & (
  { kind: "only-place" } | { kind: "only-order"; cell: Place }
);

export function simpleSteps(view: View): Step[] {
  const steps = new Map<number, Step>();
  for (const [order, [at, ...others]] of view.options.entries()) {
    if (at && !others.length) steps.set(order, { kind: "only-place", order, at });
  }
  for (const cell of view.free) {
    const [taker, ...others] = takersOf(view, cell);
    if (taker && !others.length && !steps.has(taker.order)) {
      steps.set(taker.order, { kind: "only-order", ...taker, cell });
    }
  }
  return [...steps.values()];
}

export const placed = (places: Places, order: number, at: Place | null): Places =>
  places.map((place, index) => (index === order ? at : place));

/** O caminho de um lugar errado até o beco. */
export interface Refutation {
  at: Place;
  /** Os encaixes a que ele obriga, na ordem. */
  forced: Step[];
  dead: Dead;
}

/** Tenta mostrar que um lugar não serve só com passos simples. Nulo se eles não bastam. */
export function refute(view: View, order: number, at: Place): Refutation | null {
  const forced: Step[] = [];
  let now = look(view.puzzle, placed(view.places, order, at));
  for (;;) {
    const dead = deadEnd(now);
    if (dead) return { at, forced, dead };
    const steps = simpleSteps(now);
    if (!steps.length) return null;
    // Havendo um passo que já leva ao beco, é ele que uma pessoa enxerga.
    const nexts = steps.map((step) => ({
      step,
      view: look(view.puzzle, placed(now.places, step.order, step.at)),
    }));
    const next = nexts.find((each) => deadEnd(each.view)) ?? nexts[0];
    if (!next) return null;
    forced.push(next.step);
    now = next.view;
  }
}

/** Achar o lugar de um pedido descartando todos os outros. */
export interface Exclusion {
  kind: "exclusion";
  order: number;
  at: Place;
  ruledOut: Refutation[];
  /** Quantos passos de cabeça isso pede. */
  effort: number;
}

/** O pedido que dá menos trabalho para fixar por exclusão. Nulo se nenhum sai só com passos simples. */
export function easiestExclusion(view: View): Exclusion | null {
  let best: Exclusion | null = null;
  for (const [order, options] of view.options.entries()) {
    if (view.places[order]) continue;
    const ruledOut: Refutation[] = [];
    const left: Place[] = [];
    for (const at of options) {
      const refutation = refute(view, order, at);
      if (refutation) ruledOut.push(refutation);
      else left.push(at);
      if (left.length > 1) break;
    }
    const [at, ...others] = left;
    if (!at || others.length) continue;
    const effort = ruledOut.reduce((total, { forced }) => total + 1 + forced.length, 0);
    if (!best || effort < best.effort) best = { kind: "exclusion", order, at, ruledOut, effort };
  }
  return best;
}

export interface Rating {
  /** A soma dos passos de cabeça. Zero quando sempre há um passo simples à vista. */
  effort: number;
  /** Quantas saídas há, em média, a cada momento. Quanto menos, mais difícil. */
  openings: number;
  /** O raciocínio mais comprido: quantos encaixes imaginar até ver que um lugar não serve. */
  deepest: number;
}

/** Resolve do começo ao fim como uma pessoa. Nulo se em algum ponto só adivinhando. */
export function rate(puzzle: Puzzle): Rating | null {
  let places: Places = puzzle.orders.map(() => null);
  let [effort, openings, deepest] = [0, 0, 0];
  for (let turn = 0; turn < puzzle.orders.length; turn += 1) {
    const view = look(puzzle, places);
    const steps = simpleSteps(view);
    const step = steps[0] ?? easiestExclusion(view);
    if (!step) return null;
    openings += Math.max(1, steps.length);
    if (step.kind === "exclusion") {
      effort += step.effort;
      deepest = Math.max(deepest, ...step.ruledOut.map(({ forced }) => forced.length));
    }
    places = placed(places, step.order, step.at);
  }
  return { effort, openings: openings / puzzle.orders.length, deepest };
}
