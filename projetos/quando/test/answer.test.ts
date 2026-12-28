import assert from "node:assert/strict";
import { test } from "node:test";
import { answerTo, readWhen, settle, type Doubt, type Reading } from "../src/index.ts";
import { brief } from "./brief.ts";

const now = { date: "2027-03-03", time: "09:00" };

const asking = (message: string): { reading: Reading; doubt: Doubt } => {
  const reading = readWhen(message, { now });
  const [doubt] = reading.doubts;
  assert.ok(doubt, `"${message}" não deu dúvida`);
  return { reading, doubt };
};

const REPLIES: [message: string, reply: string, settled: string][] = [
  ["sexta que vem às 15h", "a do dia 12", "12/03 15:00"],
  ["sexta que vem às 15h", "12", "12/03 15:00"],
  ["sexta que vem às 15h", "dessa semana", "05/03 15:00"],
  ["sexta que vem às 15h", "a da semana que vem", "12/03 15:00"],
  ["sexta que vem às 15h", "a primeira", "05/03 15:00"],
  ["sexta que vem às 15h", "na outra", "12/03 15:00"],
  ["sexta que vem às 15h", "essa sexta", "05/03 15:00"],
  ["sexta que vem às 15h", "sexta agora", "05/03 15:00"],
  ["sexta que vem às 15h", "essa", "05/03 15:00"],
  ["sexta que vem às 15h", "essa não, a outra", "12/03 15:00"],
  ["sexta que vem às 15h", "a segunda", "12/03 15:00"],
  ["amanhã às 7", "da noite", "04/03 19:00"],
  ["amanhã às 7", "de manhã", "04/03 07:00"],
  ["amanhã às 7", "19h", "04/03 19:00"],
  ["amanhã às 7", "às 7 da noite por favor", "04/03 19:00"],
  ["quarta às 15h", "hoje mesmo", "03/03 15:00"],
  // Na leitura, a primeira escolha é a semana que vem; na pergunta, hoje vem antes.
  ["quarta às 15h", "a primeira", "03/03 15:00"],
  ["quarta às 15h", "dia 10", "10/03 15:00"],
  ["quinta, dia 10 de março", "quarta mesmo", "10/03"],
  ["até sexta que vem", "a do dia 12", "03/03-12/03"],
  ["fim de semana que vem", "dia 13", "13/03-14/03"],
];

void test("entende a resposta à pergunta e fecha a dúvida", () => {
  for (const [message, reply, expected] of REPLIES) {
    const { reading, doubt } = asking(message);
    const index = answerTo(doubt, reply, { now });
    assert.notEqual(index, null, `"${message}" e "${reply}": não entendeu`);
    const settled = settle(reading, doubt, index ?? 0);
    assert.equal(brief(settled, now.date), expected, `"${message}" e "${reply}"`);
  }
});

void test("resposta que não decide não escolhe por ninguém", () => {
  for (const [message, reply] of [
    ["sexta que vem", "sexta"],
    ["sexta que vem", "sim"],
    ["sexta que vem", "tanto faz"],
    ["sexta que vem", "melhor segunda dia 8"],
    ["amanhã às 7", "7"],
    ["amanhã às 7", "pode ser"],
  ] as const) {
    const { doubt } = asking(message);
    assert.equal(answerTo(doubt, reply, { now }), null, `"${message}" e "${reply}"`);
  }
});

void test("duas dúvidas se fecham uma de cada vez", () => {
  const { reading, doubt } = asking("quarta às 7");
  const byDay = settle(reading, doubt, answerTo(doubt, "hoje", { now }) ?? -1);
  assert.equal(brief(byDay, now.date), "03/03 07:00 ; ?am_pm(07:00 19:00)");
  const [hours] = byDay.doubts;
  assert.ok(hours);
  assert.equal(brief(settle(byDay, hours, 1), now.date), "03/03 19:00");
});

void test("fechar uma dúvida não muda a leitura recebida", () => {
  const { reading, doubt } = asking("mudar de sexta que vem para segunda às 10h");
  const copy = structuredClone(reading);
  settle(reading, doubt, 1);
  assert.deepEqual(reading, copy);
  assert.deepEqual(settle(reading, doubt, 9), reading);
});
