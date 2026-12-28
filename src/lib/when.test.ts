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
    ["2h da madrugada", { time: "02:00" }],
    ["8h da noite", { time: "20:00" }],
    ["às 7 horas da noite", { time: "19:00" }],
    ["7h e meia da noite", { time: "19:30" }],
    ["8h à noite", { time: "20:00" }],
    ["9h da manhã", { time: "09:00" }],
    ["sexta à noite, às 8", { date: "2026-12-25", time: "20:00" }],
    ["amanhã de manhã, às 6h30", { date: "2026-12-25", time: "06:30" }],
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
    "boa noite",
    "sexta 12 de manhã",
    "12h da noite",
    "10 à tarde",
    "oi",
    "",
  ])("%s: diz mais que um dia e uma hora, ou não diz nenhum", (typed) => {
    expect(readWhen(typed, TODAY)).toBeNull();
  });
});

describe("com uma lista de horários na tela", () => {
  it.each([
    ["1h30", ["23:00", "01:30"], "01:30"],
    ["às 6", ["06:00", "18:00"], "06:00"],
    ["às 2", ["01:30", "14:00"], "14:00"],
    ["às 8", ["13:00", "20:00"], "20:00"],
    // Nem todo horário livre cabe na lista, mas ela diz a que horas se atende.
    ["2h15", ["23:00", "01:30"], "02:15"],
    ["às 8", ["13:00", "20:30"], "20:00"],
    ["às 8", ["07:00", "09:00", "20:30"], "08:00"],
    ["às 2", ["09:00", "11:30"], "14:00"],
    ["às 9", ["14:00", "17:30"], "09:00"],
    ["1h30 da tarde", ["01:30", "13:30"], "13:30"],
    ["8 da noite", ["08:00"], "20:00"],
  ])("%s, vendo %j: é %s", (typed, offered, time) => {
    expect(readWhen(typed, TODAY, { offered })).toEqual({ time });
  });

  it("o número sozinho segue a mesma regra", () => {
    expect(readBareHour("6", { offered: ["06:00", "07:30"] })).toBe("06:00");
    expect(readBareHour("6", { offered: ["09:00", "18:00"] })).toBe("18:00");
  });
});

describe("sabendo quando o negócio atende", () => {
  /** Das 9h às 21h, e no sábado, das 7h às 13h. */
  const BARBERSHOP = [
    ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 9 * 60, endMinute: 21 * 60 })),
    { weekday: 6, startMinute: 7 * 60, endMinute: 13 * 60 },
  ];
  /** Das 18h às 2h, de sexta para sábado. */
  const STUDIO = [
    { weekday: 5, startMinute: 18 * 60, endMinute: 24 * 60 },
    { weekday: 6, startMinute: 0, endMinute: 2 * 60 },
  ];
  const [FRIDAY, SATURDAY] = ["2026-12-25", "2026-12-26"];

  it.each([
    ["sexta às 7", FRIDAY, "19:00"],
    ["sexta às 8h30", FRIDAY, "20:30"],
    ["sábado às 8h30", SATURDAY, "08:30"],
    // As duas servem: vale o costume.
    ["sexta às 10", FRIDAY, "10:00"],
    // Nenhuma serve, mas só uma é perto de quando se atende.
    ["sábado às 6", SATURDAY, "06:00"],
    // O que a pessoa disse vale mais que o horário do negócio.
    ["sexta às 7 da manhã", FRIDAY, "07:00"],
    ["sexta 19h", FRIDAY, "19:00"],
  ])("barbearia: %s", (typed, date, time) => {
    expect(readWhen(typed, TODAY, { openHours: BARBERSHOP })).toEqual({ date, time });
  });

  it.each([
    ["sábado 01:00", SATURDAY, "01:00"],
    // Já fechou, e ainda assim é dessa hora que se fala.
    ["sábado às 2h", SATURDAY, "02:00"],
    ["sexta à 1h", FRIDAY, "01:00"],
  ])("estúdio que vara a noite: %s", (typed, date, time) => {
    expect(readWhen(typed, TODAY, { openHours: STUDIO })).toEqual({ date, time });
  });

  it("sem dia na frase, vale o de que já se falava", () => {
    const openHours = BARBERSHOP;
    expect(readWhen("às 8h30", TODAY, { openHours, date: SATURDAY })).toEqual({ time: "08:30" });
    expect(readWhen("às 8h30", TODAY, { openHours, date: FRIDAY })).toEqual({ time: "20:30" });
    expect(readBareHour("7", { openHours, date: FRIDAY })).toBe("19:00");
  });

  it("a lista na tela diz mais que o horário do negócio", () => {
    const openHours = [{ weekday: 5, startMinute: 7 * 60, endMinute: 22 * 60 }];
    const clues = { openHours, offered: ["14:00", "20:00"], date: FRIDAY };
    expect(readWhen("às 8", TODAY, clues)).toEqual({ time: "20:00" });
    // O dia está quase cheio, mas o negócio abre de manhã e não atende às 19h30.
    const clinic = [{ weekday: 5, startMinute: 7 * 60, endMinute: 19 * 60 }];
    const afternoon = { openHours: clinic, offered: ["14:00", "18:00"], date: FRIDAY };
    expect(readWhen("7h30", TODAY, afternoon)).toEqual({ time: "07:30" });
  });

  it("um palpite só desempata o que as outras pistas não resolvem", () => {
    const openHours = BARBERSHOP;
    const read = (text: string, guess: string) =>
      readWhen(text, TODAY, { openHours, date: FRIDAY, guess })?.time;
    expect(read("às 10", "22:00")).toBe("10:00");
    expect(read("às 9h30", "21:30")).toBe("09:30");
    expect(read("às 7", "07:00")).toBe("19:00");
    const allDay = [{ weekday: 5, startMinute: 7 * 60, endMinute: 23 * 60 }];
    expect(readWhen("às 8", TODAY, { openHours: allDay, date: FRIDAY, guess: "20:00" })).toEqual({
      time: "20:00",
    });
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
