import assert from "node:assert/strict";
import { test } from "node:test";
import { randomFrom } from "../../comum/sorteio.ts";
import { Timeline, type Task } from "../src/timeline.ts";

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

const labelsOf = (tasks: readonly Task[]): string[] => tasks.map(({ label }) => label);

void test("uma janela leva o que cabe nela", () => {
  const timeline = new Timeline(0);
  for (const at of [10, 12, 15, 30]) timeline.at(at, String(at), () => {});
  assert.deepEqual(labelsOf(timeline.takeWindow(5)), ["10", "12", "15"]);
  assert.deepEqual([timeline.now, timeline.next], [15, 30]);
});

void test("quem precisa do mundo parado não corre junto de ninguém", () => {
  const timeline = new Timeline(0);
  timeline.at(10, "antes", () => {});
  timeline.alone(11, "conferência", () => {});
  timeline.at(12, "depois", () => {});
  const windows = [timeline.takeWindow(5), timeline.takeWindow(5), timeline.takeWindow(5)];
  assert.deepEqual(windows.map(labelsOf), [["antes"], ["conferência"], ["depois"]]);
});

void test("cada tarefa de uma janela vê a sua hora, mesmo depois de esperar", async () => {
  const timeline = new Timeline(0);
  const seen: number[] = [];
  const look = async (): Promise<void> => {
    await new Promise((resolve) => setImmediate(resolve));
    seen.push(timeline.now);
    timeline.after(1, "seguinte", () => {});
  };
  for (const at of [10, 14]) timeline.at(at, String(at), look);
  await Promise.all(timeline.takeWindow(5).map(async (task) => timeline.run(task)));
  assert.deepEqual(seen, [10, 14]);
  // O que a primeira marcou cai no meio da janela: é o próximo, e o relógio de fora não volta.
  assert.equal(timeline.next, 11);
  assert.deepEqual(labelsOf(timeline.takeWindow(5)), ["seguinte", "seguinte"]);
  assert.equal(timeline.now, 15);
});
