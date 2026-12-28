import assert from "node:assert/strict";
import { test } from "node:test";
import { readForm, START, START_CHOICES, type Choices } from "../src/form.ts";
import { leversFor } from "../src/levers.ts";
import { perClient } from "../src/model.ts";

void test("quanto cada mudança pesa é a diferença do que sobra", () => {
  const { plan, clients } = readForm(START, START_CHOICES);
  const now = perClient(plan, clients);
  const levers = leversFor(START, START_CHOICES);
  assert.equal(levers.length, 7);
  const [first] = levers;
  assert.equal(first?.subject, "quem paga a Meta");
  // Quem deixa de pagar a Meta fica com o que pagava.
  assert.ok(Math.abs((first?.delta ?? 0) - now.meta) < 1e-9);
  const weights = levers.map(({ delta }) => Math.abs(delta));
  assert.deepEqual(
    weights,
    weights.toSorted((a, b) => b - a),
  );
});

void test("aplicar uma mudança e desfazê-la volta ao mesmo lugar", () => {
  const choices: Choices = { ...START_CHOICES };
  for (const lever of leversFor(START, choices)) {
    if (!lever.choices) continue;
    const back = leversFor(START, { ...choices, ...lever.choices }).find(
      ({ subject }) => subject === lever.subject,
    );
    assert.ok(back && Math.abs(back.delta + lever.delta) < 1e-9, lever.label);
    assert.deepEqual({ ...choices, ...lever.choices, ...back.choices }, choices, lever.label);
  }
});

void test("a mudança que passa do limite do formulário não é oferecida", () => {
  const full = leversFor({ ...START, clients: "4.000", price: "4.995" }, START_CHOICES);
  assert.ok(!full.some(({ subject }) => subject === "quantos assinantes você tem"));
  assert.ok(!full.some(({ subject }) => subject === "o preço"));
});
