import assert from "node:assert/strict";
import { test } from "node:test";
import { installVirtualDate, setClock } from "../src/virtual-date.ts";

const NIGHT = Date.UTC(2027, 2, 3, 0, 38, 26);
const before = new Date(0);

installVirtualDate();
setClock(() => NIGHT);

void test("sem argumento, a data é a do simulador", () => {
  assert.equal(Date.now(), NIGHT);
  assert.equal(new Date().getTime(), NIGHT);
  assert.equal(new Date(5).getTime(), 5);
  assert.equal(new Date(2027, 0, 1).getFullYear(), 2027);
});

void test("uma data criada antes da troca continua sendo uma data", () => {
  assert.ok(before instanceof Date);
  assert.ok(new Date() instanceof Date);
});

// Foi o que aconteceu: às 21h38 de terça o robô simulado achava que já era quarta.
void test("a biblioteca de fuso do AgendaIA continua lendo a hora do negócio", async () => {
  const { TZDate } = await import("@date-fns/tz");
  const local = new TZDate(NIGHT, "America/Sao_Paulo");
  assert.deepEqual([local.getDate(), local.getHours(), local.getMinutes()], [2, 21, 38]);
  assert.equal(new TZDate(2027, 2, 2, 21, 38, 26, "America/Sao_Paulo").getTime(), NIGHT);
});
