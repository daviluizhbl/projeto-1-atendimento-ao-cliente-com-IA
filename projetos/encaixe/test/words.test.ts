import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOSEN } from "../src/chosen.ts";
import { gameOf } from "../src/daily.ts";
import { hintFor } from "../src/hint.ts";
import type { Clue, Puzzle } from "../src/puzzle.ts";
import { busyName, clock, demand, lasting, linesFor, message } from "../src/words.ts";

void test("as horas e as durações se leem como na agenda", () => {
  assert.deepEqual(
    [0, 1, 7].map((slot) => clock({ opens: 480 }, slot)),
    ["8h", "8h30", "11h30"],
  );
  assert.deepEqual([1, 2, 3, 4].map(lasting), ["30 min", "1h", "1h30", "2h"]);
  assert.deepEqual(
    [busyName({ opens: 660 }, 2), busyName({ opens: 480 }, 2)],
    ["almoço", "ocupado"],
  );
});

const PUZZLE: Puzzle = {
  staff: [
    { name: "Bruno", article: "o" },
    { name: "Carla", article: "a" },
  ],
  ...{ opens: 540, slots: 6, busy: [[], []] },
  orders: [],
};

const KINDS: Clue["kind"][] = [
  ...(["with", "not", "from", "until", "at"] as const),
  ...(["after", "before", "together", "next", "same"] as const),
];

/** Uma exigência de cada tipo, falando da Carla, das 10h ou do Edu. */
function clueOf(kind: Clue["kind"]): Clue {
  if (kind === "with" || kind === "not") return { kind, column: 1 };
  if (kind === "from" || kind === "until" || kind === "at") return { kind, slot: 2 };
  return { kind, other: 1 };
}

/** Todas as frases de uma exigência, dita por alguém e pelo dono de um bicho. */
function everyLine(kind: Clue["kind"], hasOwner: boolean): string[] {
  return Array.from({ length: linesFor(kind, hasOwner) }, (_line, turn) => {
    const clue = clueOf(kind);
    const puzzle: Puzzle = {
      ...{ ...PUZZLE, opens: 540, busy: [[], [turn]] },
      orders: [
        { name: "Mel", article: "a", service: "banho", size: 1, clues: [clue] },
        { name: "Edu", article: "o", service: "banho", size: 1, clues: [] },
      ],
    };
    return message(puzzle, 0, hasOwner);
  });
}

void test("cada frase diz de quem ou de que hora fala, e está bem escrita", () => {
  for (const hasOwner of [false, true]) {
    for (const kind of KINDS) {
      const lines = everyLine(kind, hasOwner);
      assert.equal(new Set(lines).size, linesFor(kind, hasOwner), kind);
      for (const line of lines) {
        const subject = kind === "with" || kind === "not" ? "Carla" : /Edu|h/;
        assert.match(line, typeof subject === "string" ? new RegExp(subject) : subject, line);
        assert.match(line, /^[A-ZÀ-Ú].*\.$/, line);
        assert.doesNotMatch(line, /undefined|  |\b(de|em) [oa] |\bd[oa] [oa] /, line);
      }
    }
  }
});

void test("a exigência em terceira pessoa também", () => {
  const puzzle: Puzzle = {
    ...PUZZLE,
    orders: [
      { name: "Mel", article: "a", service: "banho", size: 1, clues: [] },
      { name: "Edu", article: "o", service: "banho", size: 1, clues: [] },
    ],
  };
  const all = KINDS.map((kind) => demand(puzzle, clueOf(kind)));
  assert.deepEqual(all, [
    "só quer a Carla",
    "não quer a Carla",
    "só pode a partir das 10h",
    "precisa terminar até as 10h",
    "precisa começar às 10h",
    "só pode depois que o Edu terminar",
    "precisa terminar antes que o Edu comece",
    "precisa começar na mesma hora que o Edu",
    "precisa vir logo depois do Edu, com a mesma pessoa",
    "precisa da mesma pessoa que o Edu",
  ]);
});

void test("os recados e as dicas de um ano não têm frase quebrada", () => {
  for (let number = 1; number <= 366; number += 5) {
    const { puzzle, solution, theme } = gameOf(number, CHOSEN);
    const texts = puzzle.orders.map((_order, order) => message(puzzle, order, theme.hasOwners));
    let places = puzzle.orders.map((): { column: number; slot: number } | null => null);
    for (;;) {
      const hint = hintFor(puzzle, places, solution);
      if (!hint) break;
      texts.push(hint.text, ...hint.reasons);
      places = places.map((place, order) => (order === hint.order ? hint.at : place));
    }
    for (const text of texts) {
      assert.match(text, /^[A-ZÀ-Ú].*\.$/, `jogo ${number}: ${text}`);
      assert.doesNotMatch(text, /undefined|Infinity|NaN| {2}|\bde [oa] [A-Z]|\bàs às|\.\./, text);
    }
  }
});
