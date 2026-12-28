import assert from "node:assert/strict";
import { test } from "node:test";
import { broken, fits, grid, isSolved, type Clue, type Place, type Puzzle } from "../src/puzzle.ts";

const order = (name: string, size: number, clues: Clue[] = []) => ({
  ...{ name, article: "a" as const, service: "corte", size, clues },
});

/** Duas pessoas, quatro meias horas; a Carla tem a terceira ocupada. */
const board = (clues: Clue[], size = 1): Puzzle => ({
  staff: [
    { name: "Bruno", article: "o" },
    { name: "Carla", article: "a" },
  ],
  ...{ opens: 540, slots: 4, busy: [[], [2]] },
  orders: [order("Ana", size, clues), order("Bia", 2)],
});

const at = (column: number, slot: number): Place => ({ column, slot });

void test("cada exigência vale nos lugares certos e só neles", () => {
  // A Bia fica com o Bruno na segunda e na terceira meia hora.
  const bia = at(0, 1);
  const everywhere = [0, 1].flatMap((column) => [0, 1, 2, 3].map((slot) => at(column, slot)));
  const cases: [Clue, (place: Place) => boolean][] = [
    [{ kind: "with", column: 1 }, ({ column }) => column === 1],
    [{ kind: "not", column: 1 }, ({ column }) => column === 0],
    [{ kind: "from", slot: 2 }, ({ slot }) => slot >= 2],
    [{ kind: "until", slot: 2 }, ({ slot }) => slot <= 1],
    [{ kind: "at", slot: 1 }, ({ slot }) => slot === 1],
    [{ kind: "after", other: 1 }, ({ slot }) => slot === 3],
    [{ kind: "before", other: 1 }, ({ slot }) => slot === 0],
    [{ kind: "together", other: 1 }, ({ slot }) => slot === 1],
    [{ kind: "next", other: 1 }, ({ column, slot }) => column === 0 && slot === 3],
    [{ kind: "same", other: 1 }, ({ column }) => column === 0],
  ];
  for (const [clue, isRight] of cases) {
    for (const place of everywhere) {
      const isKept = broken(board([clue]), [place, bia], 0).length === 0;
      assert.equal(isKept, isRight(place), `${JSON.stringify(clue)} em ${JSON.stringify(place)}`);
    }
  }
});

void test("quem demora mais precisa sair a tempo", () => {
  const puzzle = board([{ kind: "until", slot: 3 }], 2);
  assert.equal(broken(puzzle, [at(0, 1), null], 0).length, 0);
  assert.equal(broken(puzzle, [at(0, 2), null], 0).length, 1);
});

void test("o que falou de alguém fora da agenda ainda não foi contrariado", () => {
  assert.deepEqual(broken(board([{ kind: "after", other: 1 }]), [at(0, 0), null], 0), []);
});

void test("só cabe onde está livre e dentro do período", () => {
  const puzzle = board([]);
  assert.ok(fits(puzzle, [null, null], 1, at(0, 2)));
  assert.ok(!fits(puzzle, [null, null], 1, at(0, 3)), "passa do fim");
  assert.ok(!fits(puzzle, [null, null], 1, at(1, 1)), "horário ocupado");
  assert.ok(!fits(puzzle, [at(0, 3), null], 1, at(0, 2)), "em cima da Ana");
  assert.ok(fits(puzzle, [null, at(0, 1)], 1, at(0, 2)), "o próprio lugar não atrapalha");
  assert.ok(!fits(puzzle, [null, null], 0, at(0, -1)));
});

void test("a agenda diz quem ocupa cada meia hora, e só fecha sem ninguém contrariado", () => {
  const puzzle = board([{ kind: "before", other: 1 }]);
  assert.deepEqual(grid(puzzle, [at(0, 0), at(0, 1)]), [
    [0, 1, 1, null],
    [null, null, "busy", null],
  ]);
  assert.ok(isSolved(puzzle, [at(0, 0), at(0, 1)]));
  assert.ok(!isSolved(puzzle, [at(0, 3), at(0, 1)]));
  assert.ok(!isSolved(puzzle, [null, at(0, 1)]));
});
