import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOSEN } from "../src/chosen.ts";
import { gameOf } from "../src/daily.ts";
import { follow, newPlay, put } from "../src/play.ts";
import {
  hintsUsed,
  historyFrom,
  parsed,
  savedFrom,
  savedText,
  shared,
  spent,
  streakOf,
  textOf,
  withDone,
  type Done,
  type History,
} from "../src/record.ts";

const onTime = (number: number): [number, Done] => [number, { seconds: 90, hints: 0, on: number }];

void test("guarda e lê de volta", () => {
  const history: History = new Map([onTime(3), [4, { seconds: 200, hints: 2, on: 9 }]]);
  assert.deepEqual(historyFrom(textOf(history)), history);
});

void test("texto mexido ou velho não derruba a página", () => {
  for (const text of [null, "", "{", "null", "7", '"a"', "{}", '[1,"b",null]', "[[1,2]]"]) {
    assert.equal(historyFrom(text).size, 0, String(text));
  }
  const mixed = '[[1,60,0,1],[2,-5,0,2],[0,1,1,1],[3,1.5,0,3],["4",1,1,1],[5,70,1,5]]';
  assert.deepEqual([...historyFrom(mixed).keys()], [1, 5]);
});

void test("só vale a primeira vez que o jogo foi fechado", () => {
  const first = withDone(new Map(), ...onTime(3));
  const again = withDone(first, 3, { seconds: 10, hints: 0, on: 3 });
  assert.equal(again.get(3)?.seconds, 90);
});

void test("dias seguidos contam só o que foi fechado no dia", () => {
  const cases: [History, number, { now: number; best: number }][] = [
    [new Map(), 5, { now: 0, best: 0 }],
    [new Map([onTime(5)]), 5, { now: 1, best: 1 }],
    [new Map([onTime(3), onTime(4)]), 5, { now: 2, best: 2 }],
    [new Map([onTime(3), onTime(4), onTime(5)]), 5, { now: 3, best: 3 }],
    [new Map([onTime(2), onTime(3)]), 5, { now: 0, best: 2 }],
    [new Map([onTime(3), [4, { seconds: 1, hints: 0, on: 5 }], onTime(5)]), 5, { now: 1, best: 1 }],
  ];
  for (const [history, today, expected] of cases) {
    assert.deepEqual(streakOf(history, today), expected, textOf(history));
  }
});

void test("o tempo se lê como se fala", () => {
  const cases: [number, string][] = [
    [0, "0 s"],
    [45, "45 s"],
    [60, "1 min"],
    [192, "3 min 12 s"],
    [3_600, "1 h"],
    [3_900, "1 h 5 min"],
  ];
  for (const [seconds, text] of cases) assert.equal(spent(seconds), text);
});

void test("o resultado para mandar não conta onde ninguém ficou", () => {
  const text = shared("Encaixe nº 28, fácil", ["first", "later", "hint"], {
    seconds: 192,
    hints: 1,
  });
  assert.equal(text, "Encaixe nº 28, fácil\n🟦⬜🟨\nFechei em 3 min 12 s, com 1 dica.");
  assert.deepEqual([0, 1, 2].map(hintsUsed), ["sem dica", "com 1 dica", "com 2 dicas"]);
});

void test("a partida volta como estava, menos o desfazer", () => {
  const { puzzle, solution } = gameOf(1, CHOSEN);
  const first = put(puzzle, solution, { ...newPlay(puzzle), held: 0 }, { column: 0, slot: 0 });
  const play = follow(solution, first, { order: 1, at: solution[1] ?? null });
  const text = JSON.stringify(savedText({ play, seconds: 75 }));
  const back = savedFrom(parsed(text), puzzle);
  assert.deepEqual(back, { play: { ...play, held: null, past: [] }, seconds: 75 });
});

void test("partida guardada que não serve para o jogo é ignorada", () => {
  const { puzzle, solution } = gameOf(1, CHOSEN);
  const flags = puzzle.orders.map(() => 0);
  const right = { p: puzzle.orders.map(() => null), m: flags, h: flags, s: [], t: 5 };
  assert.ok(savedFrom(right, puzzle));
  const { column, slot } = solution[0] ?? { column: 0, slot: 0 };
  const bad: unknown[] = [
    ...[null, 7, "x", [], {}],
    { ...right, p: [] },
    { ...right, p: puzzle.orders.map(() => [0, 99]) },
    { ...right, p: puzzle.orders.map(() => [column, slot]) },
    { ...right, p: puzzle.orders.map(() => "a") },
    { ...right, m: [1] },
    { ...right, s: "a" },
    { ...right, t: -1 },
  ];
  for (const value of bad) assert.equal(savedFrom(value, puzzle), null, JSON.stringify(value));
});
