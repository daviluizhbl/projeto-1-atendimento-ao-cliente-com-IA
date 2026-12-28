import { isAbout, type Clue, type Place, type Places, type Puzzle } from "./puzzle.ts";

// A busca que prova quantas soluções um quebra-cabeça tem. Quem joga não pensa assim: para isso,
// veja `reason.ts`. Como roda dezenas de vezes para criar cada jogo, cada coluna é um número em
// que o bit 0 é a primeira meia hora.

interface Bond {
  kind: Extract<Clue, { other: number }>["kind"];
  /** Quem disse e de quem falou. */
  from: number;
  about: number;
}

const bondsOf = ({ orders }: Puzzle): Bond[][] => {
  const bonds: Bond[][] = orders.map(() => []);
  for (const [from, { clues }] of orders.entries()) {
    for (const clue of clues) {
      if (!isAbout(clue)) continue;
      const bond = { kind: clue.kind, from, about: clue.other };
      bonds[from]?.push(bond);
      bonds[clue.other]?.push(bond);
    }
  }
  return bonds;
};

/** Os bits de `from` em diante. */
const since = (from: number): number => (from > 30 ? 0 : -1 << Math.max(0, from));

/** Em que meias horas de cada coluna o pedido pode começar, só pelo que ele diz de si. */
function startsAlone({ staff, slots, orders }: Puzzle): number[][] {
  return orders.map(({ size, clues }) =>
    staff.map((_person, column) => {
      let starts = 2 ** Math.max(0, slots - size + 1) - 1;
      for (const clue of clues) {
        if (clue.kind === "with" && clue.column !== column) starts = 0;
        if (clue.kind === "not" && clue.column === column) starts = 0;
        if (clue.kind === "from") starts &= since(clue.slot);
        if (clue.kind === "until") starts &= ~since(clue.slot - size + 1);
        if (clue.kind === "at") starts &= 1 << clue.slot;
      }
      return starts;
    }),
  );
}

/** Quantos bits estão ligados. */
function bits(mask: number): number {
  let [left, total] = [mask, 0];
  for (; left; left &= left - 1) total += 1;
  return total;
}

/** A busca passou do limite de trabalho sem chegar a uma resposta. */
export class SearchTooLong extends Error {}

/** Quantas voltas a busca dá antes de desistir. Um quebra-cabeça comum pede algumas centenas. */
const PATIENCE = 20_000;

/**
 * As soluções, até `most` delas. A agenda fecha sem buraco, então a primeira meia hora livre de uma
 * coluna é sempre o começo de alguém. A cada volta, a busca segue por onde há menos escolha: a
 * coluna com menos candidatos ou o pedido com menos lugares.
 */
export function solutions(puzzle: Puzzle, most: number): Place[][] {
  const { orders, slots, staff } = puzzle;
  const sizes = orders.map(({ size }) => size);
  const alone = startsAlone(puzzle);
  const bonds = bondsOf(puzzle);
  const columns = staff.map((_person, column) => column);
  const full = 2 ** slots - 1;
  const taken = columns.map((column) =>
    (puzzle.busy[column] ?? []).reduce((mask, slot) => mask | (1 << slot), 0),
  );
  const slotOf = orders.map(() => -1);
  const columnOf = orders.map(() => -1);
  const found: Place[][] = [];
  let turns = 0;

  /** Onde o pedido pode começar nesta coluna, com quem já tem lugar. */
  const startsOf = (order: number, column: number): number => {
    const size = sizes[order] ?? 0;
    let blocked = taken[column] ?? 0;
    let starts = alone[order]?.[column] ?? 0;
    for (let step = 0; step < size && starts; step += 1) {
      starts &= ~blocked;
      blocked >>= 1;
    }
    for (const { kind, from, about } of starts ? (bonds[order] ?? []) : []) {
      const isMine = from === order;
      const other = isMine ? about : from;
      const slot = slotOf[other] ?? -1;
      if (slot < 0) continue;
      const end = slot + (sizes[other] ?? 0);
      const isAfter = kind === "after" ? isMine : !isMine;
      if (kind === "after" || kind === "before") {
        starts &= isAfter ? since(end) : ~since(slot - size + 1);
      } else if (kind === "together") {
        starts &= 1 << slot;
      } else if (columnOf[other] !== column) {
        starts = 0;
      } else if (kind === "next") {
        starts &= isMine ? 1 << end : slot >= size ? 1 << (slot - size) : 0;
      }
    }
    return starts;
  };

  const place = (order: number, column: number, slot: number): void => {
    const piece = ((1 << (sizes[order] ?? 0)) - 1) << slot;
    slotOf[order] = slot;
    columnOf[order] = column;
    taken[column] = (taken[column] ?? 0) | piece;
    visit();
    taken[column] = (taken[column] ?? 0) & ~piece;
    slotOf[order] = columnOf[order] = -1;
  };

  const visit = (): void => {
    turns += 1;
    if (turns > PATIENCE) throw new SearchTooLong();
    let isDone = true;
    /** Os inteiros que cabem na primeira meia hora livre de cada coluna. */
    const takers = columns.map(() => 0);
    const firsts = columns.map((column) => {
      const free = ~(taken[column] ?? 0) & full;
      return free ? 31 - Math.clz32(free & -free) : -1;
    });
    let [tightest, fewest] = [-1, Infinity];
    let options: number[] = [];
    for (let order = 0; order < orders.length; order += 1) {
      if (slotOf[order] !== -1) continue;
      isDone = false;
      const starts = columns.map((column) => startsOf(order, column));
      const total = starts.reduce((sum, mask) => sum + bits(mask), 0);
      if (total === 0) return;
      if (total < fewest) [tightest, fewest, options] = [order, total, starts];
      for (const column of columns) {
        const first = firsts[column] ?? -1;
        if (first >= 0 && (starts[column] ?? 0) & (1 << first)) {
          takers[column] = (takers[column] ?? 0) | (1 << order);
        }
      }
    }
    if (isDone) {
      if (firsts.every((first) => first === -1)) {
        found.push(orders.map((_order, i) => ({ column: columnOf[i] ?? 0, slot: slotOf[i] ?? 0 })));
      }
      return;
    }
    let column = -1;
    for (const each of columns) {
      if (firsts[each] === -1) continue;
      const total = bits(takers[each] ?? 0);
      if (total === 0) return;
      if (total < fewest) [column, fewest] = [each, total];
    }
    if (column !== -1) {
      for (let order = 0; order < orders.length && found.length < most; order += 1) {
        if ((takers[column] ?? 0) & (1 << order)) place(order, column, firsts[column] ?? 0);
      }
      return;
    }
    for (const each of columns) {
      for (let slot = 0; slot < slots && found.length < most; slot += 1) {
        if ((options[each] ?? 0) & (1 << slot)) place(tightest, each, slot);
      }
    }
  };
  visit();
  return found;
}

export const hasOneSolution = (puzzle: Puzzle): boolean => solutions(puzzle, 2).length === 1;

export const samePlace = (a: Place | null | undefined, b: Place | null | undefined): boolean =>
  a?.column === b?.column && a?.slot === b?.slot;

export const samePlaces = (a: Places, b: Places): boolean =>
  a.length === b.length && a.every((place, index) => samePlace(place, b[index]));
