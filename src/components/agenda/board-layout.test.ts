import { describe, expect, it } from "vitest";
import { minutesOn, placeSideBySide, tallEnoughToTouch, visibleHours } from "./board-layout";

const SP = "America/Sao_Paulo";

describe("minutesOn", () => {
  const range = (startsAt: string, endsAt: string) => ({
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
  });

  it("usa o relógio do negócio, e não o de quem olha", () => {
    const appointment = range("2027-03-01T12:00:00Z", "2027-03-01T12:30:00Z");
    expect(minutesOn("2027-03-01", appointment, SP)).toEqual({ start: 540, end: 570 });
    expect(minutesOn("2027-03-01", appointment, "America/Manaus")).toEqual({
      start: 480,
      end: 510,
    });
  });

  it("corta à meia-noite o que vira a noite ou dura dias", () => {
    const vacation = range("2027-03-01T21:00:00Z", "2027-03-03T12:00:00Z"); // 18:00 a 09:00
    expect(minutesOn("2027-03-01", vacation, SP)).toEqual({ start: 1080, end: 1440 });
    expect(minutesOn("2027-03-02", vacation, SP)).toEqual({ start: 0, end: 1440 });
    expect(minutesOn("2027-03-03", vacation, SP)).toEqual({ start: 0, end: 540 });
  });
});

describe("tallEnoughToTouch", () => {
  it.each([
    ["o que é curto", [600, 605], [600, 615]],
    ["o que já tem tamanho", [600, 630], [600, 630]],
    ["o que é curto e termina à meia-noite", [1435, 1440], [1425, 1440]],
  ] as const)("%s", (_, [start, end], [top, bottom]) => {
    expect(tallEnoughToTouch({ start, end })).toEqual({ start: top, end: bottom });
  });
});

describe("visibleHours", () => {
  it("arredonda para fora, em horas cheias", () => {
    expect(
      visibleHours([
        { start: 570, end: 600 },
        { start: 540, end: 1090 },
      ]),
    ).toEqual({ start: 9, end: 19 });
  });

  it("sem nada para mostrar, um dia comum", () => {
    expect(visibleHours([])).toEqual({ start: 8, end: 18 });
  });
});

describe("placeSideBySide", () => {
  const place = (...ranges: [number, number][]) =>
    placeSideBySide(ranges.map(([start, end]) => ({ start, end }))).map(
      ({ start, lane, lanes }) => `${start}: ${lane + 1} de ${lanes}`,
    );

  it("quem não se sobrepõe ocupa a largura toda", () => {
    expect(place([540, 570], [570, 600])).toEqual(["540: 1 de 1", "570: 1 de 1"]);
  });

  it("quem se sobrepõe divide a largura, e uma faixa livre é reaproveitada", () => {
    expect(place([540, 600], [540, 570], [570, 600], [600, 630])).toEqual([
      "540: 1 de 2",
      "540: 2 de 2",
      "570: 2 de 2",
      "600: 1 de 1",
    ]);
  });
});
