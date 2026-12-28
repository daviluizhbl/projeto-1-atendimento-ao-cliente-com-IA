import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { installVirtualRandom, seedIds } from "../src/virtual-random.ts";

installVirtualRandom();

const drawn = () => ({
  node: randomUUID(),
  web: crypto.randomUUID(),
  code: randomInt(1_000_000),
  bytes: [...crypto.getRandomValues(new Uint8Array(8))],
});

void test("a mesma semente dá os mesmos IDs, e outra semente dá outros", () => {
  seedIds(7);
  const [first, second] = [drawn(), drawn()];
  assert.notDeepEqual(first, second);
  seedIds(7);
  assert.deepEqual([drawn(), drawn()], [first, second]);
  seedIds(8);
  assert.notDeepEqual(drawn(), first);
});

void test("os IDs têm a forma que o Postgres e o Zod esperam", () => {
  const seen = new Set<string>();
  for (let round = 0; round < 500; round += 1) {
    const { node, web, code } = drawn();
    for (const id of [node, web]) {
      assert.match(id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
      seen.add(id);
    }
    assert.ok(Number.isInteger(code) && code >= 0 && code < 1_000_000);
  }
  assert.equal(seen.size, 1000);
});
