// As regras do jogo: a agenda, os pedidos e o que cada pedido exige.

/** Um lugar na agenda: com quem e em que meia hora começa, a contar da abertura. */
export interface Place {
  column: number;
  slot: number;
}

/** O que alguém pede. `other` é a posição do outro pedido na lista. */
export type Clue =
  /** Só com esta pessoa. */
  | { kind: "with"; column: number }
  /** Com qualquer uma, menos esta. */
  | { kind: "not"; column: number }
  /** Começa nesta meia hora ou depois dela. */
  | { kind: "from"; slot: number }
  /** Já terminou quando esta meia hora começa. */
  | { kind: "until"; slot: number }
  | { kind: "at"; slot: number }
  /** Só começa quando o outro já terminou, com qualquer pessoa. */
  | { kind: "after"; other: number }
  /** Já terminou quando o outro começa, com qualquer pessoa. */
  | { kind: "before"; other: number }
  /** Começa na mesma hora que o outro. */
  | { kind: "together"; other: number }
  /** Começa assim que o outro termina, com a mesma pessoa. */
  | { kind: "next"; other: number }
  /** Com a mesma pessoa que o outro. */
  | { kind: "same"; other: number };

export interface Person {
  name: string;
  article: "o" | "a";
}

export interface Order extends Person {
  service: string;
  /** Quantas meias horas dura. */
  size: number;
  clues: Clue[];
}

export interface Puzzle {
  /** Quem atende. Cada pessoa é uma coluna da agenda. */
  staff: Person[];
  /** A abertura, em minutos desde a meia-noite. */
  opens: number;
  /** Quantas meias horas tem o período. */
  slots: number;
  /** As meias horas já ocupadas de cada coluna. */
  busy: number[][];
  orders: Order[];
}

/** Onde está cada pedido, na ordem da lista. Nulo é quem ainda não foi encaixado. */
export type Places = readonly (Place | null)[];

export const isAbout = (clue: Clue): clue is Extract<Clue, { other: number }> => "other" in clue;

/** Se um pedido de tamanho `size`, começando em `at`, atende a uma exigência que só fala dele. */
function holdsAlone(clue: Exclude<Clue, { other: number }>, at: Place, size: number): boolean {
  switch (clue.kind) {
    case "with":
      return at.column === clue.column;
    case "not":
      return at.column !== clue.column;
    case "from":
      return at.slot >= clue.slot;
    case "until":
      return at.slot + size <= clue.slot;
    case "at":
      return at.slot === clue.slot;
  }
}

/** Se dois pedidos, nos lugares deles, atendem ao que o primeiro disse do segundo. */
function holdsWith(
  kind: Extract<Clue, { other: number }>["kind"],
  mine: Place & { size: number },
  theirs: Place & { size: number },
): boolean {
  switch (kind) {
    case "after":
      return mine.slot >= theirs.slot + theirs.size;
    case "before":
      return mine.slot + mine.size <= theirs.slot;
    case "together":
      return mine.slot === theirs.slot;
    case "next":
      return mine.column === theirs.column && mine.slot === theirs.slot + theirs.size;
    case "same":
      return mine.column === theirs.column;
  }
}

/** Se a exigência vale com o pedido em `at`. Verdadeira também quando o outro ainda não tem lugar. */
export function holds(
  { orders }: Pick<Puzzle, "orders">,
  places: Places,
  order: number,
  clue: Clue,
  at: Place,
): boolean {
  const size = orders[order]?.size ?? 0;
  if (!isAbout(clue)) return holdsAlone(clue, at, size);
  const place = places[clue.other];
  const theirs = orders[clue.other]?.size ?? 0;
  return !place || holdsWith(clue.kind, { ...at, size }, { ...place, size: theirs });
}

/** As exigências de um pedido que o lugar dele descumpre. */
export function broken(puzzle: Puzzle, places: Places, order: number): Clue[] {
  const at = places[order];
  if (!at) return [];
  return (puzzle.orders[order]?.clues ?? []).filter(
    (clue) => !holds(puzzle, places, order, clue, at),
  );
}

/** Quem ocupa cada meia hora de cada coluna: a posição do pedido, "busy" ou nulo se está livre. */
export function grid(puzzle: Puzzle, places: Places): (number | "busy" | null)[][] {
  const cells = puzzle.staff.map((_person, column) =>
    Array.from({ length: puzzle.slots }, (_empty, slot) =>
      puzzle.busy[column]?.includes(slot) ? ("busy" as const) : null,
    ),
  ) as (number | "busy" | null)[][];
  for (const [order, place] of places.entries()) {
    if (!place) continue;
    const size = puzzle.orders[order]?.size ?? 0;
    for (let slot = place.slot; slot < place.slot + size; slot += 1) {
      const column = cells[place.column];
      if (column) column[slot] = order;
    }
  }
  return cells;
}

/** Se o pedido cabe ali sem passar por cima de ninguém. Não olha o que ele exige. */
export function fits(puzzle: Puzzle, places: Places, order: number, at: Place): boolean {
  const size = puzzle.orders[order]?.size ?? 0;
  if (at.slot < 0 || at.slot + size > puzzle.slots) return false;
  const others = places.map((place, index) => (index === order ? null : place));
  const column = grid(puzzle, others)[at.column];
  return !!column && column.slice(at.slot, at.slot + size).every((cell) => cell === null);
}

/** A agenda está fechada quando todos têm lugar e ninguém foi contrariado. */
export const isSolved = (puzzle: Puzzle, places: Places): boolean =>
  places.length === puzzle.orders.length &&
  places.every((place) => place !== null) &&
  puzzle.orders.every((_order, index) => broken(puzzle, places, index).length === 0);
