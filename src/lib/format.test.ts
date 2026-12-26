import { describe, expect, it } from "vitest";
import {
  formatContact,
  formatDate,
  formatDay,
  formatDayAndTime,
  formatDayMonth,
  formatDuration,
  formatMinute,
  formatPhone,
  formatPrice,
  formatTime,
  formatWeekday,
} from "./format";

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

describe("para o meio de uma frase", () => {
  it("dia curto e hora, no fuso do negócio", () => {
    expect(formatDayAndTime(instant, "America/Sao_Paulo")).toBe("quinta-feira, 24/12, às 00:30");
    expect(formatDayAndTime(instant, "America/Manaus")).toBe("quarta-feira, 23/12, às 23:30");
  });

  it("preço em reais, a partir de centavos", () => {
    expect(formatPrice(70_00)).toBe("R$ 70,00");
    expect(formatPrice(1_234_56)).toBe("R$ 1.234,56");
  });
});

describe("medidas e telefones", () => {
  it("telefone brasileiro como se escreve; o de fora fica como veio", () => {
    expect(formatPhone("+5511988887777")).toBe("(11) 98888-7777");
    expect(formatPhone("+551133334444")).toBe("(11) 3333-4444");
    expect(formatPhone("+351912345678")).toBe("+351912345678");
  });

  it("quem é a pessoa, com o que se sabe dela", () => {
    const phone = "+5511988887777";
    expect(formatContact({ name: "Duda", phone })).toBe("Duda · (11) 98888-7777");
    expect(formatContact({ name: null, phone })).toBe("(11) 98888-7777");
    expect(formatContact({ name: null, phone: null })).toBe("Cliente sem nome");
  });

  it("duração por extenso, sem zeros", () => {
    expect([0, 45, 60, 90, 1440, 2880, 1500].map(formatDuration)).toEqual([
      "0 min",
      "45 min",
      "1 h",
      "1 h 30 min",
      "1 dia",
      "2 dias",
      "25 h",
    ]);
  });

  it("minutos desde a meia-noite", () => {
    expect([0, 545, 1440].map(formatMinute)).toEqual(["00:00", "09:05", "24:00"]);
  });

  it("um dia do calendário não muda com o fuso de quem olha", () => {
    expect(formatDate("2026-12-24")).toBe("Quinta-feira, 24 de dezembro");
    expect(formatDate("2026-12-24", "short")).toBe("quinta-feira, 24/12");
    expect(formatDayMonth("2027-01-07")).toBe("7 de janeiro");
    expect(["2026-12-24", "2026-12-26"].map(formatWeekday)).toEqual(["qui", "sáb"]);
  });
});
