import assert from "node:assert/strict";
import { test } from "node:test";
import { FIELDS, problemOf, readForm, START, START_CHOICES } from "../src/form.ts";
import { BRACKETS, MODELS, OFFERS, RECEIVING, REFERENCES } from "../src/research.ts";

void test("a página abre com uma conta que dá para fazer", () => {
  assert.equal(problemOf(START), null);
  const { plan, team, clients, goal } = readForm(START, START_CHOICES);
  assert.deepEqual({ team, clients, goal }, { team: 3, clients: 20, goal: 3_000 });
  assert.equal(plan.byRobot, 0.8);
  assert.equal(plan.reading.input, 3_000);
  assert.equal(plan.isMetaPaidByClient, false);
  assert.ok(Math.abs(plan.fixed - (77.99 + 159 + 3.33)) < 1e-9);
});

void test("o número digitado do jeito brasileiro entra na conta", () => {
  const typed = { ...START, price: "R$ 89,90", bookings: "1.200", byRobot: "75%" };
  const { plan } = readForm(typed, { ...START_CHOICES, payer: "client", receiving: "card" });
  assert.equal(plan.price, 89.9);
  assert.equal(plan.bookings, 1_200);
  assert.equal(plan.byRobot, 0.75);
  assert.equal(plan.receiving.share, 0.0299);
  assert.equal(plan.isMetaPaidByClient, true);
});

void test("cada engano aponta o campo certo, e diz o que fazer", () => {
  for (const field of FIELDS) {
    for (const typed of ["", "abc", "-1", "999.999.999.999"]) {
      const problem = problemOf({ ...START, [field]: typed });
      assert.equal(problem?.field, field, `${field}: ${typed}`);
      assert.match(problem.message, /^Digite .+\.$/);
    }
  }
  assert.equal(problemOf({ ...START, clients: "2,5" })?.field, "clients");
  assert.equal(problemOf({ ...START, byRobot: "101" })?.field, "byRobot");
  assert.equal(problemOf({ ...START, reminders: "0" }), null);
});

void test("uma escolha que não existe mais volta para a primeira", () => {
  const { plan } = readForm(START, { model: "sumiu", receiving: "sumiu", payer: "me" });
  assert.equal(plan.model, MODELS[0]);
  assert.equal(plan.receiving, RECEIVING[0]);
});

void test("todo preço pesquisado tem fonte, e as listas estão na ordem que a conta espera", () => {
  const urls = [
    ...OFFERS.map(({ url }) => url),
    ...MODELS.map(({ source }) => source.url),
    ...REFERENCES.flatMap(({ sources }) => sources.map(({ url }) => url)),
  ];
  for (const url of urls) assert.equal(new URL(url).protocol, "https:");
  for (const { sources, note } of REFERENCES) assert.ok(sources.length > 0 && note.endsWith("."));
  for (const { note } of OFFERS) assert.ok(note.endsWith("."), note);
  const costs = MODELS.map(({ input, output }) => input * 3_000 + output * 500);
  assert.deepEqual(
    costs,
    costs.toSorted((a, b) => a - b),
  );
  const years = BRACKETS.map(({ upTo }) => upTo);
  assert.deepEqual(
    years,
    years.toSorted((a, b) => a - b),
  );
});
