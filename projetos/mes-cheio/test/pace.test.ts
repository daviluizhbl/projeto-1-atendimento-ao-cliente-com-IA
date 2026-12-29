import assert from "node:assert/strict";
import { test } from "node:test";
import { instantOf } from "../src/local.ts";
import { gatherAt, inPool, isRush, PACES, rushOf } from "../src/pace.ts";
import type { Shop } from "../src/shop.ts";
import { HOUR, MINUTE, SECOND } from "../src/timeline.ts";

const span = (weekday: number, from: number, to: number) => ({
  weekday,
  from: from * 60,
  to: to * 60,
});
/** Terça das 9h às 12h e das 14h às 18h; quarta das 13h às 20h. */
const SHOP = {
  hours: [span(2, 9, 12), span(2, 14, 18), span(3, 13, 20)],
} as unknown as Shop;
const TUESDAY = "2027-03-02";
const at = (date: string, hour: number, minute = 0): number => instantOf(date, hour * 60 + minute);

void test("o aperto do dia começa uma hora depois da última abertura", () => {
  assert.equal(rushOf(SHOP, at(TUESDAY, 3)), at(TUESDAY, 15));
  assert.equal(rushOf(SHOP, at("2027-03-03", 22)), at("2027-03-03", 14));
  // No dia em que não abre, a página e o robô continuam atendendo.
  assert.equal(rushOf(SHOP, at("2027-03-07", 10)), at("2027-03-07", 12));
});

void test("sem aperto, cada coisa acontece na hora dela", () => {
  const gather = gatherAt(SHOP, PACES.normal);
  assert.equal(isRush(PACES.normal), false);
  assert.equal(gather(at(TUESDAY, 9, 30), at(TUESDAY, 0)), at(TUESDAY, 9, 30));
});

void test("na correria, o dia inteiro cai em poucos minutos", () => {
  const { burst } = PACES.correria;
  assert.ok(isRush(PACES.correria) && burst !== null);
  const gather = gatherAt(SHOP, PACES.correria);
  const rush = at(TUESDAY, 15);
  for (let minute = 1; minute < 14 * 60; minute += 7) {
    const planned = at(TUESDAY, 0, minute) + 13 * SECOND;
    const gathered = gather(planned, at(TUESDAY, 0));
    assert.ok(rush <= gathered && gathered < rush + burst, `${minute}`);
  }
});

void test("o que não cabe no aperto de hoje vai para o de amanhã, ou fica onde estava", () => {
  const gather = gatherAt(SHOP, PACES.correria);
  const late = at(TUESDAY, 17);
  const tomorrow = gather(late, late);
  assert.ok(Math.abs(tomorrow - at("2027-03-03", 14)) < 4 * MINUTE);
  assert.equal(gather(late, late, late + HOUR), late);
});

void test("com cinco mãos, ninguém pega mais que cinco, e nada fica para trás", async () => {
  const items = Array.from({ length: 23 }, (_, index) => index);
  const started: number[] = [];
  let [busy, peak] = [0, 0];
  await inPool(items, 5, async (item) => {
    started.push(item);
    busy += 1;
    peak = Math.max(peak, busy);
    await new Promise((resolve) => setTimeout(resolve, (item % 3) * 2));
    busy -= 1;
  });
  assert.deepEqual(started, items);
  assert.equal(peak, 5);
  await inPool([], 5, () => Promise.reject(new Error("não há o que fazer")));
});
