import assert from "node:assert/strict";
import { test } from "node:test";
import { exactDate, exactTime, localNow, readWhen, slotsThatFit } from "../src/index.ts";

const NOW = { date: "2027-03-03", time: "09:00" };

/** Horários livres de quinta (4) a quarta (10), de duas em duas horas, das 9h às 19h. */
const FREE = Array.from({ length: 7 }, (_, day) =>
  ["09:00", "11:00", "13:00", "15:00", "17:00", "19:00"].map((time) => ({
    date: `2027-03-${String(day + 4).padStart(2, "0")}`,
    time,
  })),
).flat();

const fits = (message: string, count = 99): string =>
  slotsThatFit(readWhen(message, { now: NOW }), FREE)
    .slice(0, count)
    .map(({ date, time }) => `${date.slice(8)} ${time}`)
    .join(", ");

const OFFERED: [said: string, offered: string][] = [
  ["quinta às 15h", "04 15:00"],
  ["sexta de manhã", "05 09:00, 05 11:00"],
  ["amanhã depois das 16h", "04 17:00, 04 19:00"],
  ["amanhã lá pelas 16h30", "04 17:00"],
  ["terça ou quinta às 11h", "04 11:00, 09 11:00"],
  ["amanhã, menos às 15h", "04 09:00, 04 11:00, 04 13:00, 04 17:00, 04 19:00"],
  ["não posso de manhã. Pode ser segunda", "08 13:00, 08 15:00, 08 17:00, 08 19:00"],
  ["segunda, o último horário", "08 19:00, 08 17:00, 08 15:00, 08 13:00, 08 11:00, 08 09:00"],
  ["dia 20", ""],
];

void test("filtra os horários livres pelo que a pessoa disse", () => {
  for (const [said, offered] of OFFERED) assert.equal(fits(said), offered, said);
});

void test("quem não disse nada aceita qualquer horário, do mais cedo para o mais tarde", () => {
  assert.equal(fits("tem horário?", 3), "04 09:00, 04 11:00, 04 13:00");
  assert.equal(slotsThatFit(readWhen("oi", { now: NOW }), FREE).length, FREE.length);
});

void test("filtrar não muda a lista recebida nem o que vem junto de cada horário", () => {
  const slots = [
    { date: "2027-03-05", time: "10:00", id: "b" },
    { date: "2027-03-04", time: "10:00", id: "a" },
  ];
  const copy = structuredClone(slots);
  const offered = slotsThatFit(readWhen("às 10h", { now: NOW }), slots);
  assert.deepEqual(slots, copy);
  assert.deepEqual(
    offered.map(({ id }) => id),
    ["a", "b"],
  );
});

void test("dia e hora exatos só quando a pessoa disse um só", () => {
  const exact = (message: string) => {
    const reading = readWhen(message, { now: NOW });
    return [exactDate(reading), exactTime(reading)];
  };
  assert.deepEqual(exact("quinta às 15h"), ["2027-03-04", "15:00"]);
  assert.deepEqual(exact("quinta"), ["2027-03-04", null]);
  assert.deepEqual(exact("às 15h"), [null, "15:00"]);
  assert.deepEqual(exact("quinta às 15h ou 16h"), ["2027-03-04", null]);
  assert.deepEqual(exact("quinta ou sexta às 15h"), [null, "15:00"]);
  assert.deepEqual(exact("quinta à tarde"), ["2027-03-04", null]);
  assert.deepEqual(exact("semana que vem"), [null, null]);
  assert.deepEqual(exact("oi"), [null, null]);
});

void test("hoje é o dia no fuso do negócio, não no do servidor", () => {
  const instant = new Date("2027-03-04T02:30:00Z");
  assert.deepEqual(localNow("America/Sao_Paulo", instant), { date: "2027-03-03", time: "23:30" });
  assert.deepEqual(localNow("America/Rio_Branco", instant), { date: "2027-03-03", time: "21:30" });
  assert.deepEqual(localNow("UTC", instant), { date: "2027-03-04", time: "02:30" });
  // Meia-noite é 00:00, nunca 24:00.
  const midnight = new Date("2027-03-04T03:00:00Z");
  assert.deepEqual(localNow("America/Sao_Paulo", midnight), { date: "2027-03-04", time: "00:00" });
});
