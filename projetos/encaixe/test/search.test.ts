import assert from "node:assert/strict";
import { test } from "node:test";
import { CASTS } from "../src/casts.ts";
import { generate } from "../src/generate.ts";
import { broken, fits, isSolved, type Place, type Places, type Puzzle } from "../src/puzzle.ts";
import { between, pick, randomFrom, type Random } from "../../comum/sorteio.ts";
import { hasOneSolution, samePlaces, solutions } from "../src/search.ts";

/** Todas as soluções, sem esperteza: tenta cada pedido em cada lugar, até alguém ser contrariado. */
function byForce(puzzle: Puzzle): Place[][] {
  const found: Place[][] = [];
  const total = puzzle.orders.reduce((sum, { size }) => sum + size, 0);
  const free = puzzle.staff.length * puzzle.slots - puzzle.busy.flat().length;
  const visit = (places: Places, order: number): void => {
    if (places.some((_place, index) => broken(puzzle, places, index).length > 0)) return;
    if (order === puzzle.orders.length) {
      // Fechar sem buraco é ocupar tudo o que estava livre.
      if (total === free && isSolved(puzzle, places)) found.push(places as Place[]);
      return;
    }
    for (let column = 0; column < puzzle.staff.length; column += 1) {
      for (let slot = 0; slot < puzzle.slots; slot += 1) {
        const at = { column, slot };
        if (!fits(puzzle, places, order, at)) continue;
        visit(
          places.map((place, index) => (index === order ? at : place)),
          order + 1,
        );
      }
    }
  };
  visit(
    puzzle.orders.map(() => null),
    0,
  );
  return found;
}

/** Tira recados ao acaso: sobram quebra-cabeças com nenhuma, uma ou muitas soluções. */
function loosened(random: Random, puzzle: Puzzle): Puzzle {
  return {
    ...puzzle,
    orders: puzzle.orders.map((order) => ({
      ...order,
      clues: order.clues.filter(() => random() < 0.7),
    })),
  };
}

/** Troca um recado por outro que pode ser impossível. */
function twisted(random: Random, puzzle: Puzzle): Puzzle {
  const victim = between(random, 0, puzzle.orders.length - 1);
  const slot = between(random, 1, puzzle.slots - 1);
  const clue = pick(random, [
    { kind: "from" as const, slot },
    { kind: "until" as const, slot },
  ]);
  return {
    ...puzzle,
    orders: puzzle.orders.map((order, index) =>
      index === victim ? { ...order, clues: [...order.clues, clue] } : order,
    ),
  };
}

const keyOf = (places: Place[]): string =>
  places.map(({ column, slot }) => `${column}:${slot}`).join(" ");

void test("a busca acha as mesmas soluções que tentar tudo", () => {
  const random = randomFrom(11);
  const counts = new Map<string, number>();
  for (let round = 0; round < 400; round += 1) {
    const columns = between(random, 2, 3);
    const shape = { columns, slots: columns === 2 ? 5 : 4, busy: between(random, 0, 3), orders: 7 };
    const made = generate(random, shape, CASTS.barber);
    if (!made) continue;
    for (const puzzle of [
      made.puzzle,
      loosened(random, made.puzzle),
      twisted(random, made.puzzle),
    ]) {
      const expected = byForce(puzzle).map(keyOf).sort();
      const found = solutions(puzzle, 100_000).map(keyOf).sort();
      assert.deepEqual(found, expected, JSON.stringify(puzzle));
      const kind = expected.length === 0 ? "none" : expected.length === 1 ? "one" : "many";
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
  }
  // O teste só vale se passou por todos os casos.
  for (const kind of ["none", "one", "many"]) assert.ok((counts.get(kind) ?? 0) > 40, kind);
});

void test("o que o gerador entrega tem uma solução só, e é a que ele diz", () => {
  const random = randomFrom(12);
  let made = 0;
  for (let round = 0; round < 120; round += 1) {
    const game = generate(random, { columns: 3, slots: 7, busy: 4, orders: 9 }, CASTS.pets);
    if (!game) continue;
    made += 1;
    assert.ok(samePlaces(solutions(game.puzzle, 2)[0] ?? [], game.solution));
    assert.ok(hasOneSolution(game.puzzle));
    const names = game.puzzle.orders.map(({ name }) => name);
    assert.equal(new Set(names).size, names.length, "nome repetido");
    assert.ok(game.puzzle.orders.every(({ clues }) => clues.length <= 2));
  }
  assert.ok(made > 40, `só ${made} deram certo`);
});
