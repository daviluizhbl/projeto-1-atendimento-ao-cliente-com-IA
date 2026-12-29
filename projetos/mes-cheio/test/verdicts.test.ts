import assert from "node:assert/strict";
import { test } from "node:test";
import { Record as Log } from "../src/record.ts";
import { Timeline } from "../src/timeline.ts";
import { Verdicts } from "../src/verdicts.ts";

const NOW = 1_000_000;

/** Confere em `NOW` e diz o que aconteceu e quando. */
function setUp(isPatient: boolean) {
  const timeline = new Timeline(NOW);
  const log = new Log();
  const verdicts = new Verdicts(timeline, log, isPatient);
  const seen: string[] = [];
  const check = (name: string) => () => {
    seen.push(`${name} às ${timeline.now - NOW}`);
  };
  return { timeline, log, verdicts, seen, check };
}

void test("uma coisa de cada vez: confere na hora", async () => {
  const { verdicts, seen, check } = setUp(false);
  await verdicts.soon(check("a"));
  await verdicts.ifQuiet("b", check("b"));
  assert.deepEqual(seen, ["a às 0", "b às 0"]);
});

void test("na correria, espera a janela terminar e volta à hora de quem pediu", async () => {
  const { timeline, verdicts, seen, check } = setUp(true);
  await timeline.run({ at: NOW + 200, run: () => verdicts.soon(check("a")) });
  await timeline.run({ at: NOW + 700, run: () => verdicts.ifQuiet("b", check("b")) });
  assert.deepEqual(seen, []);
  await verdicts.settle({ end: NOW + 900, isQuiet: true });
  assert.deepEqual(seen, ["a às 200", "b às 700"]);
  // Cada uma se confere uma vez só.
  await verdicts.settle({ end: NOW + 1_900, isQuiet: true });
  assert.equal(seen.length, 2);
});

void test("o que a agenda mudou no meio fica sem conferir, e a conta registra", async () => {
  const { log, verdicts, seen, check } = setUp(true);
  await verdicts.soon(check("a"));
  await verdicts.ifQuiet("a página", check("b"));
  await verdicts.settle({ end: NOW, isQuiet: false });
  assert.deepEqual(seen, ["a às 0"]);
  assert.equal(log.counts.get("sem conferir, porque a agenda mudou junto: a página"), 1);
});
