import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOSEN } from "../src/chosen.ts";
import { gameOf } from "../src/daily.ts";
import { MOTIFS, tilesOf, tilingsFor, TURNS, type Motif } from "../src/tiles.ts";

void test("cada painel tem um azulejo por quadrado, girado em quartos de volta", () => {
  for (const motif of Object.keys(MOTIFS) as Motif[]) {
    for (const turns of Object.keys(TURNS) as (keyof typeof TURNS)[]) {
      const body = tilesOf({ motif, turns }, 5, 3);
      assert.equal(body.match(/<path /g)?.length, 15);
      for (const [, angle] of body.matchAll(/rotate\((-?\d+)/g)) {
        assert.ok(["90", "180", "270"].includes(angle ?? ""), `${motif} ${turns}: ${angle}`);
      }
    }
  }
});

void test("o mesmo jogo tem sempre os mesmos azulejos, e jogos diferentes, outros", () => {
  const { puzzle } = gameOf(1, CHOSEN);
  assert.deepEqual(tilingsFor(1, puzzle.orders.length), tilingsFor(1, puzzle.orders.length));
  const walls = Array.from({ length: 60 }, (_day, seed) =>
    JSON.stringify(tilingsFor(seed, puzzle.orders.length)),
  );
  assert.equal(new Set(walls).size, walls.length);
});

void test("ninguém tem a mesma forma que o vizinho da lista", () => {
  for (let number = 1; number <= 100; number += 1) {
    const tilings = tilingsFor(number, gameOf(number, CHOSEN).puzzle.orders.length);
    for (const [index, { motif }] of tilings.entries()) {
      assert.notEqual(motif, tilings[index + 1]?.motif, `jogo ${number}`);
    }
  }
});
