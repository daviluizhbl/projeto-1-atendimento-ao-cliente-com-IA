import assert from "node:assert/strict";
import { test } from "node:test";
import { randomFrom } from "../../comum/sorteio.ts";
import { Timeline } from "../src/timeline.ts";

const drain = (timeline: Timeline): string[] => {
  const labels: string[] = [];
  for (let task = timeline.take(); task; task = timeline.take()) labels.push(task.label);
  return labels;
};

void test("as tarefas saem na ordem da hora e, na mesma hora, na ordem em que foram marcadas", () => {
  const timeline = new Timeline(0);
  for (const [at, label] of [
    [30, "c"],
    [10, "a"],
    [30, "d"],
    [20, "b"],
    [30, "e"],
  ] as const) {
    timeline.at(at, label, () => {});
  }
  assert.deepEqual(drain(timeline), ["a", "b", "c", "d", "e"]);
  assert.equal(timeline.now, 30);
});

void test("mil horas sorteadas saem em ordem", () => {
  const random = randomFrom(7);
  const timeline = new Timeline(0);
  const instants = Array.from({ length: 1_000 }, () => Math.floor(random() * 500));
  for (const at of instants) timeline.at(at, String(at), () => {});
  assert.deepEqual(
    drain(timeline).map(Number),
    [...instants].sort((a, b) => a - b),
  );
});

void test("o que se marca para o passado acontece agora: o relógio não volta", () => {
  const timeline = new Timeline(100);
  timeline.at(50, "atrasada", () => {});
  timeline.take();
  assert.equal(timeline.now, 100);
});

void test("uma janela leva o relógio até o fim dela", () => {
  const timeline = new Timeline(0);
  for (const at of [10, 12, 14, 30]) timeline.at(at, String(at), () => {});
  assert.deepEqual(
    timeline.takeWindow(5).map(({ label }) => label),
    ["10", "12", "14"],
  );
  assert.equal(timeline.now, 15);
  assert.equal(timeline.next, 30);
});
