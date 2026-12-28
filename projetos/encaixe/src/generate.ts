import { holds, isAbout, type Clue, type Person, type Place, type Puzzle } from "./puzzle.ts";
import { between, pick, shuffled, type Random } from "../../comum/sorteio.ts";
import { hasOneSolution, samePlaces, SearchTooLong, solutions } from "./search.ts";

/** O tamanho de um quebra-cabeça. */
export interface Shape {
  columns: number;
  slots: number;
  /** Quantas meias horas já ocupadas a agenda tem, no total. */
  busy: number;
  /** Quantos pedidos, no máximo. */
  orders: number;
}

/** Quem pode aparecer: nomes e serviços por duração, em meias horas. */
export interface Cast {
  staff: Person[];
  clients: Person[];
  /** De meia hora a duas horas. */
  services: string[][];
}

interface Piece extends Place {
  size: number;
}

/** Marca as meias horas ocupadas, em blocos de uma ou duas, sem isolar um pedaço que ninguém usa. */
function blocksFor(random: Random, { columns, slots, busy }: Shape): number[][] {
  const blocks: number[][] = Array.from({ length: columns }, () => []);
  let left = busy;
  for (const column of shuffled(
    random,
    blocks.map((_block, index) => index),
  )) {
    if (left <= 0) break;
    const size = Math.min(left, between(random, 1, 2));
    const start = between(random, 0, slots - size);
    blocks[column] = Array.from({ length: size }, (_slot, index) => start + index);
    left -= size;
  }
  return blocks;
}

/** Corta os espaços livres em pedidos de meia hora a duas horas. */
function cut(random: Random, { slots }: Shape, busy: number[][]): Piece[] {
  const pieces: Piece[] = [];
  for (const [column, taken] of busy.entries()) {
    let slot = 0;
    while (slot < slots) {
      if (taken.includes(slot)) {
        slot += 1;
        continue;
      }
      let end = slot;
      while (end < slots && !taken.includes(end)) end += 1;
      // Uma hora é o mais comum; duas, o mais raro.
      const size = Math.min(end - slot, pick(random, [1, 1, 2, 2, 2, 3, 3, 4]));
      pieces.push({ column, slot, size });
      slot += size;
    }
  }
  return pieces;
}

const WEIGHTS: Record<Clue["kind"], number> = {
  ...{ with: 3, not: 3, from: 4, until: 4, at: 0.4 },
  ...{ after: 3, before: 3, together: 2, next: 1.5, same: 2 },
};

/** Tudo que é verdade sobre um pedido na solução, e que ele poderia ter dito. */
function truths(pieces: Piece[], order: number, { columns, slots }: Shape): Clue[] {
  const mine = pieces[order];
  if (!mine) return [];
  const end = mine.slot + mine.size;
  const clues: Clue[] = [
    { kind: "with", column: mine.column },
    { kind: "at", slot: mine.slot },
  ];
  if (columns > 2) {
    for (let column = 0; column < columns; column += 1) {
      if (column !== mine.column) clues.push({ kind: "not", column });
    }
  }
  for (let slot = 1; slot <= mine.slot; slot += 1) clues.push({ kind: "from", slot });
  for (let slot = end; slot < slots; slot += 1) clues.push({ kind: "until", slot });
  for (const [other, theirs] of pieces.entries()) {
    if (other === order) continue;
    if (mine.slot >= theirs.slot + theirs.size) clues.push({ kind: "after", other });
    if (end <= theirs.slot) clues.push({ kind: "before", other });
    if (mine.slot === theirs.slot) clues.push({ kind: "together", other });
    if (mine.column !== theirs.column) continue;
    clues.push({ kind: "same", other });
    if (mine.slot === theirs.slot + theirs.size) clues.push({ kind: "next", other });
  }
  return clues;
}

/** Quantas coisas cada um diz, no máximo. Mais do que isso vira contrato, e não recado. */
const MOST_CLUES = 2;

/** Se a frase nova combina com o que a pessoa já disse, sem repetir assunto. */
function suits(clues: Clue[], next: Clue): boolean {
  if (clues.length >= MOST_CLUES) return false;
  const topic = ({ kind }: Clue): string =>
    kind === "with" || kind === "not" || kind === "same" ? "who" : kind === "at" ? "when" : kind;
  const kinds = [...clues.map(topic), topic(next)];
  if (new Set(kinds).size !== kinds.length) return false;
  // "Às 10h" já diz tudo sobre a hora, e "logo depois dela" já diz com quem.
  const isTimed = (clue: Clue) => !["with", "not", "same"].includes(clue.kind);
  const all = [...clues, next];
  if (all.some(({ kind }) => kind === "at") && all.filter(isTimed).length > 1) return false;
  if (all.some(({ kind }) => kind === "next") && all.length > 1) return false;
  // Falar de duas pessoas diferentes confunde quem lê.
  return all.filter(isAbout).length < 2;
}

function weighted(random: Random, clues: Clue[]): Clue {
  const total = clues.reduce((sum, { kind }) => sum + WEIGHTS[kind], 0);
  let left = random() * total;
  for (const clue of clues) {
    left -= WEIGHTS[clue.kind];
    if (left <= 0) return clue;
  }
  return pick(random, clues);
}

/** Um quebra-cabeça com uma solução só e sem recado sobrando. Nulo se o sorteio não deu em nada. */
export function generate(...from: Parameters<typeof attempt>): ReturnType<typeof attempt> {
  try {
    return attempt(...from);
  } catch (error) {
    if (error instanceof SearchTooLong) return null;
    throw error;
  }
}

function attempt(
  random: Random,
  shape: Shape,
  cast: Cast,
): { puzzle: Puzzle; solution: Place[] } | null {
  const busy = blocksFor(random, shape);
  const pieces = shuffled(random, cut(random, shape, busy));
  if (pieces.length > shape.orders) return null;
  const names = shuffled(random, cast.clients).slice(0, pieces.length);
  const puzzle: Puzzle = {
    staff: shuffled(random, cast.staff).slice(0, shape.columns),
    ...{ opens: pick(random, [8, 9, 13, 14]) * 60, slots: shape.slots, busy },
    orders: pieces.map(({ size }, index) => ({
      ...(names[index] as Person),
      ...{ service: pick(random, cast.services[size - 1] ?? [""]), size, clues: [] },
    })),
  };
  const solution = pieces.map(({ column, slot }) => ({ column, slot }));
  const pool = pieces.map((_piece, order) => truths(pieces, order, shape));

  // Enquanto houver outra solução, alguém diz uma verdade que acaba com ela.
  for (let round = 0; round < 60; round += 1) {
    const other = solutions(puzzle, 2).find((found) => !samePlaces(found, solution));
    if (!other) break;
    const useful = pool.flatMap((clues, order) =>
      clues
        .filter(
          (clue) =>
            suits(puzzle.orders[order]?.clues ?? [], clue) &&
            !holds(puzzle, other, order, clue, other[order] as Place),
        )
        .map((clue) => ({ order, clue })),
    );
    if (!useful.length) return null;
    const clue = weighted(
      random,
      useful.map((each) => each.clue),
    );
    const speaker = useful.find((each) => each.clue === clue);
    if (speaker) puzzle.orders[speaker.order]?.clues.push(clue);
  }
  if (!hasOneSolution(puzzle)) return null;

  // Tira o que não faz falta: cada recado que fica é necessário.
  const said = puzzle.orders.flatMap(({ clues }, order) => clues.map((clue) => ({ order, clue })));
  for (const { order, clue } of shuffled(random, said)) {
    const clues = puzzle.orders[order]?.clues;
    if (!clues) continue;
    const at = clues.indexOf(clue);
    clues.splice(at, 1);
    if (!hasOneSolution(puzzle)) clues.splice(at, 0, clue);
  }
  return { puzzle, solution };
}
