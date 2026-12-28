import assert from "node:assert/strict";
import { test } from "node:test";
import { randomFrom } from "../../comum/sorteio.ts";
import { addDays } from "../src/local.ts";
import {
  dayWords,
  isYes,
  noTo,
  THANKS,
  timeWords,
  withTypo,
  yesTo,
  type Asked,
} from "../src/phrases.ts";

const ASKED: Asked[] = ["book", "reschedule", "cancel", "attendance", "offer"];

void test("todo sim é um sim na régua do simulador, e nenhum não ou obrigado é", () => {
  const random = randomFrom(3);
  for (const asked of ASKED) {
    for (let round = 0; round < 300; round += 1) {
      const [yes, no] = [yesTo(random, asked), noTo(random, asked)];
      assert.ok(isYes(yes), yes);
      assert.ok(!isYes(no), no);
    }
  }
  for (const thanks of THANKS) assert.ok(!isYes(thanks), thanks);
});

void test("dia 5 só vale para o próximo dia 5", () => {
  const random = randomFrom(5);
  for (let round = 0; round < 300; round += 1) {
    assert.ok(!/^dia \d+$/.test(dayWords(random, "2027-04-05", "2027-03-02")));
    assert.notEqual(dayWords(random, addDays("2027-03-02", 7), "2027-03-02"), "terça");
  }
});

void test("erro de digitação só em palavra grande", () => {
  const random = randomFrom(9);
  for (let round = 0; round < 50; round += 1) {
    assert.equal(withTypo(random, "sim ok 15h"), "sim ok 15h");
    assert.notEqual(withTypo(random, "quero marcar"), "");
  }
  assert.match(timeWords(random, 15 * 60 + 30), /15/);
});
