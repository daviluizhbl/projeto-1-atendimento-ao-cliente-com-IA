import { describe, expect, it } from "vitest";
import { formatDay, formatTime } from "./format";

// 24/12 às 00:30 em São Paulo; em Manaus, uma hora a menos, ainda é dia 23.
const instant = new Date("2026-12-24T03:30:00Z");

describe("formatTime", () => {
  it("mostra a hora do fuso do negócio, com dois dígitos e sem AM/PM", () => {
    expect(formatTime(instant, "America/Sao_Paulo")).toBe("00:30");
    expect(formatTime(instant, "America/Manaus")).toBe("23:30");
  });
});

describe("formatDay", () => {
  it("usa o dia do fuso do negócio e começa com maiúscula", () => {
    expect(formatDay(instant, "America/Sao_Paulo")).toBe("Quinta-feira, 24 de dezembro");
    expect(formatDay(instant, "America/Manaus")).toBe("Quarta-feira, 23 de dezembro");
  });
});
