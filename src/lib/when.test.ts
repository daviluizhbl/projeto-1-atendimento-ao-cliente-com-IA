import { describe, expect, it } from "vitest";
import { findDates, findWhen, readBareDay, readBareHour, readWhen } from "./when";

/** Quinta-feira. */
const TODAY = "2026-12-24";

describe("readWhen", () => {
  it.each([
    ["hoje", { date: "2026-12-24" }],
    ["hj às 15h", { date: "2026-12-24", time: "15:00" }],
    ["Amanhã!", { date: "2026-12-25" }],
    ["depois de amanhã", { date: "2026-12-26" }],
    ["amanhã de manhã", { date: "2026-12-25" }],
    ["sexta", { date: "2026-12-25" }],
    ["na próxima segunda-feira", { date: "2026-12-28" }],
    ["quinta", { date: "2026-12-31" }],
    ["sábado que vem", { date: "2026-12-26" }],
    ["28/12", { date: "2026-12-28" }],
    ["05/01", { date: "2027-01-05" }],
    ["dia 5/1/27", { date: "2027-01-05" }],
    ["dia 28", { date: "2026-12-28" }],
    ["dia 5", { date: "2027-01-05" }],
    ["28 de dezembro", { date: "2026-12-28" }],
    ["dia 1 de março", { date: "2027-03-01" }],
    ["15h", { time: "15:00" }],
    ["15:30", { time: "15:30" }],
    ["às 15h30", { time: "15:30" }],
    ["15 horas", { time: "15:00" }],
    ["9 da manhã", { time: "09:00" }],
    ["3 da tarde", { time: "15:00" }],
    ["às 3", { time: "15:00" }],
    ["às 3 e meia", { time: "15:30" }],
    ["às 7", { time: "07:00" }],
    ["8 da noite", { time: "20:00" }],
    ["meio-dia", { time: "12:00" }],
    ["pode ser amanhã às 15h?", { date: "2026-12-25", time: "15:00" }],
    ["sexta 10h", { date: "2026-12-25", time: "10:00" }],
    ["dia 10 às 15", { date: "2027-01-10", time: "15:00" }],
    ["28/12 às 9:45", { date: "2026-12-28", time: "09:45" }],
  ])("%s", (typed, expected) => {
    expect(readWhen(typed, TODAY)).toEqual(expected);
  });

  it.each([
    "não posso sexta",
    "sexta ou sábado",
    "depois das 15h",
    "15 homens",
    "31/02",
    "25h",
    "10",
    "oi",
    "",
  ])("%s: diz mais que um dia e uma hora, ou não diz nenhum", (typed) => {
    expect(readWhen(typed, TODAY)).toBeNull();
  });
});

describe("findWhen", () => {
  it("acha no meio da frase", () => {
    expect(findWhen("quero cortar o cabelo amanhã às 15h com o Rafael", TODAY)).toEqual({
      date: "2026-12-25",
      time: "15:00",
      rest: "quero cortar o cabelo com o rafael",
    });
  });

  it.each(["a segunda via da nota", "é a quinta vez que peço", "a segunda opção"])(
    "%s: conta, e não diz dia",
    (text) => {
      expect(findWhen(text, TODAY)).not.toHaveProperty("date");
    },
  );

  it("com dois dias, não escolhe nenhum", () => {
    expect(findWhen("mudar de quinta para sexta às 10h", TODAY)).toEqual({
      time: "10:00",
      rest: "mudar de para",
    });
  });
});

describe("um número sozinho é o que foi perguntado", () => {
  it.each([
    ["15", "15:00"],
    ["3", "15:00"],
    ["9", "09:00"],
    ["31", null],
    ["sim", null],
  ])("hora %s", (typed, expected) => {
    expect(readBareHour(typed)).toBe(expected);
  });

  it.each([
    ["28", "2026-12-28"],
    ["5", "2027-01-05"],
    ["32", null],
  ])("dia %s", (typed, expected) => {
    expect(readBareDay(typed, TODAY)).toBe(expected);
  });
});

it("findDates devolve todos os dias citados, e cada um uma vez", () => {
  expect([...findDates("sexta ou sábado? dia 25 não dá", TODAY)]).toEqual([
    "2026-12-25",
    "2026-12-26",
  ]);
  expect([...findDates("oi, tudo bem?", TODAY)]).toEqual([]);
});
