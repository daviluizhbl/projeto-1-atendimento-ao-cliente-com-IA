import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOSEN } from "../src/chosen.ts";
import { gameOf } from "../src/daily.ts";
import {
  follow,
  hold,
  marksOf,
  newPlay,
  put,
  restart,
  standingOf,
  startAt,
  take,
  undo,
  type Play,
} from "../src/play.ts";
import { fits, type Place, type Puzzle } from "../src/puzzle.ts";
import { between, pick, randomFrom } from "../../comum/sorteio.ts";
import { samePlace, samePlaces } from "../src/search.ts";

const at = (column: number, slot: number): Place => ({ column, slot });

/** Duas pessoas, seis meias horas; a segunda pessoa tem a terceira ocupada. */
const PUZZLE: Puzzle = {
  staff: [
    { name: "Bruno", article: "o" },
    { name: "Carla", article: "a" },
  ],
  ...{ opens: 540, slots: 6, busy: [[], [2]] },
  orders: [
    { name: "Ana", article: "a", service: "corte", size: 2, clues: [] },
    { name: "Bia", article: "a", service: "corte", size: 2, clues: [{ kind: "from", slot: 2 }] },
    { name: "Caio", article: "o", service: "barba", size: 1, clues: [] },
  ],
};
const SOLUTION = [at(0, 0), at(0, 2), at(1, 0)];
const [ANA, BIA, CAIO] = [0, 1, 2];

/** Pega cada pedido e toca no lugar, na ordem. */
const played = (...moves: [number, Place][]): Play =>
  moves.reduce(
    (play, [order, place]) => put(PUZZLE, SOLUTION, { ...play, held: order }, place),
    newPlay(PUZZLE),
  );

void test("começa no lugar tocado quando cabe", () => {
  assert.deepEqual(startAt(PUZZLE, [null, null, null], ANA, at(0, 3)), at(0, 3));
});

void test("sobe para preencher o vão que a pessoa apontou", () => {
  assert.deepEqual(startAt(PUZZLE, [null, null, null], ANA, at(1, 1)), at(1, 0));
  assert.deepEqual(startAt(PUZZLE, [null, null, null], ANA, at(0, 5)), at(0, 4));
  assert.deepEqual(startAt(PUZZLE, [null, at(0, 3), null], ANA, at(0, 2)), at(0, 1));
});

void test("não passa por cima do que já estava ocupado antes do jogo", () => {
  assert.equal(startAt(PUZZLE, [null, null, null], ANA, at(1, 2)), null);
  const play = { ...newPlay(PUZZLE), held: ANA };
  assert.equal(put(PUZZLE, SOLUTION, play, at(1, 2)), play);
});

void test("empurrar um põe esse na mão; empurrar dois devolve os dois à lista", () => {
  const one = played([ANA, at(0, 0)], [BIA, at(0, 0)]);
  assert.deepEqual([one.places, one.held], [[null, at(0, 0), null], ANA]);
  const two = played([CAIO, at(0, 1)], [ANA, at(0, 2)], [BIA, at(0, 1)]);
  assert.deepEqual([two.places, two.held], [[null, at(0, 1), null], null]);
});

void test("tocar de novo solta, e pôr no mesmo lugar não conta como mudança", () => {
  const held = hold(newPlay(PUZZLE), ANA);
  assert.equal(held.held, ANA);
  assert.equal(hold(held, ANA).held, null);
  const placed = played([ANA, at(0, 0)]);
  const again = put(PUZZLE, SOLUTION, hold(placed, ANA), at(0, 0));
  assert.deepEqual([again.past.length, again.held], [1, null]);
});

void test("tirar deixa na mão, e desfazer volta um passo por vez", () => {
  const two = played([ANA, at(0, 0)], [BIA, at(0, 2)]);
  const taken = take(SOLUTION, two, BIA);
  assert.deepEqual([taken.places[BIA], taken.held], [null, BIA]);
  const back = undo(SOLUTION, taken);
  assert.deepEqual([back.places, back.held], [two.places, null]);
  const empty = undo(SOLUTION, undo(SOLUTION, back));
  assert.ok(empty.places.every((place) => place === null));
  assert.equal(undo(SOLUTION, empty), empty);
});

void test("recomeçar dá para desfazer, e não apaga o que já se errou", () => {
  const play = played([ANA, at(0, 3)], [CAIO, at(1, 0)]);
  const empty = restart(PUZZLE, SOLUTION, play);
  assert.ok(empty.places.every((place) => place === null));
  assert.deepEqual(empty.missed, [true, false, false]);
  assert.deepEqual(undo(SOLUTION, empty).places, play.places);
});

void test("o resultado conta quem foi de primeira, quem mudou e quem veio de dica", () => {
  let play = played([ANA, at(0, 3)], [ANA, at(0, 0)], [CAIO, at(1, 0)]);
  play = follow(SOLUTION, play, { order: BIA, at: at(0, 2) });
  assert.ok(standingOf(PUZZLE, play.places).isSolved);
  assert.deepEqual(marksOf(play), ["later", "first", "hint"]);
});

void test("a situação diz quem falta e quem foi contrariado", () => {
  const { isSolved, waiting, upset } = standingOf(PUZZLE, [null, at(0, 0), null]);
  assert.deepEqual({ isSolved, waiting, upset }, { isSolved: false, waiting: 2, upset: [BIA] });
});

void test("mil jogadas ao acaso: ninguém se sobrepõe, e desfazer tudo esvazia a agenda", () => {
  const random = randomFrom(3);
  for (const number of [1, 5, 6]) {
    const { puzzle, solution } = gameOf(number, CHOSEN);
    let play = newPlay(puzzle);
    for (let round = 0; round < 1_000; round += 1) {
      const order = between(random, 0, puzzle.orders.length - 1);
      const cell = at(
        between(random, 0, puzzle.staff.length - 1),
        between(random, 0, puzzle.slots - 1),
      );
      const before = play;
      play = pick(random, [
        () => hold(play, order),
        () => put(puzzle, solution, play, cell),
        () => put(puzzle, solution, { ...play, held: order }, cell),
        () => take(solution, play, order),
        () => undo(solution, play),
      ])();
      for (const [each, place] of play.places.entries()) {
        if (place) assert.ok(fits(puzzle, play.places, each, place), `volta ${round}`);
      }
      // Só o que mudou a agenda entra no desfazer.
      if (play.past.length > before.past.length) {
        assert.ok(!samePlaces(play.places, before.places));
      }
      const right = play.places.flatMap((place, each) =>
        place && samePlace(place, solution[each]) ? [each] : [],
      );
      assert.deepEqual([...play.settled].sort(), right.sort());
    }
    while (play.past.length) play = undo(solution, play);
    assert.ok(play.places.every((place) => place === null));
  }
});
