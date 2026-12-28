import { broken, fits, grid, isSolved, type Place, type Places, type Puzzle } from "./puzzle.ts";
import { placed } from "./reason.ts";
import { samePlace } from "./search.ts";

// Uma partida: o que está na agenda, o que está na mão e o que dá para desfazer. Nada aqui conhece
// a tela, e cada função devolve uma partida nova.

export interface Play {
  places: Places;
  /** O pedido na mão, esteja ele na lista ou na agenda. */
  held: number | null;
  /** As agendas de antes, da mais antiga para a mais nova. */
  past: readonly Places[];
  /** Quem já esteve em um lugar errado. */
  missed: readonly boolean[];
  /** Quem uma dica encaixou. */
  helped: readonly boolean[];
  /** Quem foi encaixado, na ordem em que ficou no lugar certo. */
  settled: readonly number[];
}

export const newPlay = ({ orders }: Puzzle): Play => ({
  places: orders.map(() => null),
  held: null,
  past: [],
  missed: orders.map(() => false),
  helped: orders.map(() => false),
  settled: [],
});

const marked = (flags: readonly boolean[], at: number): boolean[] =>
  flags.map((flag, index) => flag || index === at);

/** Guarda a agenda de antes e troca pela nova. */
function moved(play: Play, places: Places, solution: Place[]): Play {
  const isRight = (order: number) => samePlace(places[order] ?? null, solution[order]);
  const still = play.settled.filter(isRight);
  const now = solution.map((_at, order) => order).filter((order) => isRight(order));
  return {
    ...play,
    places,
    past: [...play.past, play.places],
    settled: [...still, ...now.filter((order) => !still.includes(order))],
  };
}

/** Pega um pedido, ou solta se já era ele que estava na mão. */
export const hold = (play: Play, order: number): Play => ({
  ...play,
  held: play.held === order ? null : order,
});

export const release = (play: Play): Play => ({ ...play, held: null });

/** Quem o pedido empurraria se ficasse em `at`. */
export function pushedBy(puzzle: Puzzle, places: Places, order: number, at: Place): number[] {
  const size = puzzle.orders[order]?.size ?? 0;
  const column = grid(puzzle, placed(places, order, null))[at.column] ?? [];
  const cells = column.slice(at.slot, at.slot + size);
  return [...new Set(cells.filter((cell) => typeof cell === "number"))];
}

/**
 * Onde o pedido começa quando alguém toca em `tapped`. Vale o lugar tocado; se ali ele não cabe,
 * sobe até caber sem deixar de cobrir o toque, para preencher o vão que a pessoa apontou. Só então
 * empurra quem estava lá. Nulo se nem assim: o vão entre os horários ocupados é menor que ele.
 */
export function startAt(
  puzzle: Puzzle,
  places: Places,
  order: number,
  tapped: Place,
): Place | null {
  const size = puzzle.orders[order]?.size ?? 0;
  const starts = Array.from({ length: size }, (_step, back) => ({
    column: tapped.column,
    slot: tapped.slot - back,
  }));
  const empty = places.map(() => null);
  return (
    starts.find((at) => fits(puzzle, places, order, at)) ??
    starts.find((at) => fits(puzzle, empty, order, at)) ??
    null
  );
}

/** Põe o que está na mão no lugar tocado. Se empurrar um só, é ele que fica na mão. */
export function put(puzzle: Puzzle, solution: Place[], play: Play, tapped: Place): Play {
  const { held, places } = play;
  if (held === null) return play;
  const at = startAt(puzzle, places, held, tapped);
  if (!at) return play;
  if (samePlace(at, places[held])) return release(play);
  const pushed = pushedBy(puzzle, places, held, at);
  const [next, ...others] = pushed;
  const cleared = places.map((place, order) => (pushed.includes(order) ? null : place));
  const isWrong = !samePlace(at, solution[held]);
  return {
    ...moved(play, placed(cleared, held, at), solution),
    missed: isWrong ? marked(play.missed, held) : play.missed,
    held: next !== undefined && !others.length ? next : null,
  };
}

/** Tira um pedido da agenda. Ele continua na mão. */
export const take = (solution: Place[], play: Play, order: number): Play =>
  play.places[order]
    ? { ...moved(play, placed(play.places, order, null), solution), held: order }
    : play;

export function undo(solution: Place[], play: Play): Play {
  const before = play.past.at(-1);
  if (!before) return play;
  return { ...moved(play, before, solution), past: play.past.slice(0, -1), held: null };
}

/** Esvazia a agenda. Dá para desfazer, e o que foi errado ou dito por uma dica continua contando. */
export const restart = (puzzle: Puzzle, solution: Place[], play: Play): Play =>
  play.places.some((place) => place !== null)
    ? {
        ...moved(
          play,
          puzzle.orders.map(() => null),
          solution,
        ),
        held: null,
      }
    : release(play);

/** Pedir uma dica já conta, mesmo sem seguir. */
export const told = (play: Play, order: number): Play => ({
  ...play,
  helped: marked(play.helped, order),
  held: null,
});

/** Segue uma dica: encaixa quem ela manda, ou tira quem estava errado. */
export const follow = (
  solution: Place[],
  play: Play,
  { order, at }: { order: number; at: Place | null },
): Play => told(moved(play, placed(play.places, order, at), solution), order);

export const hintsIn = ({ helped }: Play): number => helped.filter(Boolean).length;

/** Em que pé está a agenda. */
export interface Standing {
  isSolved: boolean;
  /** Quantos ainda não têm lugar. */
  waiting: number;
  /** Quem está em um lugar que contraria o próprio recado. */
  upset: number[];
}

export function standingOf(puzzle: Puzzle, places: Places): Standing {
  return {
    isSolved: isSolved(puzzle, places),
    waiting: places.filter((place) => place === null).length,
    upset: puzzle.orders
      .map((_order, order) => order)
      .filter((order) => broken(puzzle, places, order).length > 0),
  };
}

/** Como cada pedido foi encaixado, na ordem em que ficou no lugar certo. */
export type Mark = "first" | "later" | "hint";

export const marksOf = ({ settled, missed, helped }: Play): Mark[] =>
  settled.map((order) => (helped[order] ? "hint" : missed[order] ? "later" : "first"));
