import { describe, expect, it } from "vitest";
import { editablePrice, parseInterval, parseMinute, parsePrice, parseWhole } from "./parse";

describe("preço digitado", () => {
  it.each([
    ["70", 70_00],
    ["70,5", 70_50],
    ["70,00", 70_00],
    ["70.50", 70_50],
    ["R$ 1.070,90", 1_070_90],
    ["1.070", 1_070_00],
    ["0", 0],
    // Em ponto flutuante, 19,99 × 100 dá 1998,9999.
    ["19,99", 19_99],
  ])("%s", (text, cents) => expect(parsePrice(text)).toBe(cents));

  it.each(["", "abc", "-5", "7,999", "1,2,3", "1.07,00"])("recusa %j", (text) =>
    expect(parsePrice(text)).toBeNull(),
  );

  it("volta para o campo do jeito que se escreve", () => {
    expect([0, 5, 70_00, 1_070_90].map(editablePrice)).toEqual([
      "0,00",
      "0,05",
      "70,00",
      "1070,90",
    ]);
    expect(parsePrice(editablePrice(1_070_90))).toBe(1_070_90);
  });
});

describe("hora digitada", () => {
  it("vira minutos desde a meia-noite", () => {
    expect([parseMinute("00:00"), parseMinute("09:30"), parseMinute("23:59")]).toEqual([
      0, 570, 1439,
    ]);
    expect(["", "9:30", "24:00", "10:60"].map(parseMinute)).toEqual([null, null, null, null]);
  });

  it("intervalo que termina à meia-noite vai até o fim do dia", () => {
    expect(parseInterval("18:00", "00:00")).toEqual({ startMinute: 1080, endMinute: 1440 });
    expect(parseInterval("18:00", "")).toBeNull();
  });
});

it("número inteiro", () => {
  expect(["30", " 5 ", "", "1,5", "-1"].map(parseWhole)).toEqual([30, 5, null, null, null]);
});
