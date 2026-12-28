import assert from "node:assert/strict";
import { test } from "node:test";
import { numberFrom } from "../../comum/numero.ts";
import { problemOf, readForm, type Fields } from "../src/form.ts";

const GOOD: Fields = { booked: "240", missed: "10", filled: "1", price: "60", saved: "40" };

void test("número do jeito que se escreve no Brasil", () => {
  for (const [typed, value] of [
    ["240", 240],
    ["1.200", 1200],
    ["12.345.678", 12_345_678],
    ["59,90", 59.9],
    ["59.90", 59.9],
    ["1.234,50", 1234.5],
    ["R$ 60", 60],
    [" 40 % ", 40],
  ] as const) {
    assert.equal(numberFrom(typed), value, typed);
  }
  for (const typed of ["", "abc", "-3", "1,2,3", "1..2", "12a", "1e3", "Infinity", "."]) {
    assert.equal(numberFrom(typed), null, typed);
  }
});

void test("o que foi digitado vira a conta, com a porcentagem de 0 a 1", () => {
  assert.equal(problemOf(GOOD), null);
  assert.deepEqual(readForm({ ...GOOD, booked: "1.240", price: "59,90" }), {
    booked: 1240,
    missed: 10,
    filled: 1,
    price: 59.9,
    saved: 0.4,
  });
});

void test("cada engano aponta o campo certo", () => {
  for (const [change, field] of [
    [{ booked: "" }, "booked"],
    [{ booked: "0", missed: "0", filled: "0" }, "booked"],
    [{ booked: "60000" }, "booked"],
    [{ booked: "10,5" }, "booked"],
    [{ missed: "300" }, "missed"],
    [{ missed: "dez" }, "missed"],
    [{ filled: "11" }, "filled"],
    [{ price: "caro" }, "price"],
    [{ price: "200000" }, "price"],
    [{ saved: "101" }, "saved"],
  ] as const) {
    const problem = problemOf({ ...GOOD, ...change });
    assert.equal(problem?.field, field, JSON.stringify(change));
    assert.ok(problem.message.endsWith("."), problem.message);
  }
});
