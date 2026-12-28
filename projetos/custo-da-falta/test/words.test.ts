import assert from "node:assert/strict";
import { test } from "node:test";
import { MONTH, recovered, type Business } from "../src/model.ts";
import { REMINDER_CUT, REMINDER_PRICE } from "../src/research.ts";
import { reminderWords } from "../src/words.ts";

/** O espaço que não quebra a linha, entre o cifrão e o número, vira um espaço comum. */
const wordsFor = (business: Business) => {
  const { title, explained } = reminderWords(business);
  return { title: title.replaceAll("\u00a0", " "), explained };
};

const SALON: Business = { booked: 240, missed: 10, filled: 1, price: 60, saved: 0.4 };

void test("o lembrete que devolve mais do que custa", () => {
  const { title, explained } = wordsFor(SALON);
  assert.equal(title, "Um lembrete automático devolveria de R$ 53 a R$ 102 por mês");
  assert.match(explained, /se paga se pelo menos 1 em cada 202 marcados faltar\.$/);
});

void test("o lembrete que pode dar prejuízo diz de quanto", () => {
  const { title } = wordsFor({ booked: 1_000, missed: 5, filled: 0, price: 60, saved: 0.4 });
  assert.equal(
    title,
    "Um lembrete automático pode custar até R$ 8,26 ou devolver até R$ 19 por mês",
  );
});

void test("sem cadeira vazia, o lembrete não se paga, e a página não diz que se pagaria", () => {
  const { title, explained } = wordsFor({ ...SALON, filled: 10 });
  assert.equal(title, "Com estes números, um lembrete automático não se paga");
  assert.doesNotMatch(explained, /se paga se/);
});

void test("o título nunca promete o que a conta não dá", () => {
  for (const booked of [1, 40, 240, 1_000, 5_000]) {
    for (const missed of [0, 1, 5, 40].filter((count) => count <= booked)) {
      for (const filled of [0, 1, 5].filter((count) => count <= missed)) {
        const business = { ...SALON, booked, missed, filled };
        const back = recovered(business, REMINDER_CUT);
        const cost = booked * REMINDER_PRICE;
        const [low, high] = [(back.low - cost) * MONTH, (back.high - cost) * MONTH];
        const { title } = wordsFor(business);
        const expected = high <= 0 ? "não se paga" : low < 0 ? "pode custar até" : "devolveria";
        assert.ok(title.includes(expected), `${JSON.stringify(business)}: ${title}`);
      }
    }
  }
});
