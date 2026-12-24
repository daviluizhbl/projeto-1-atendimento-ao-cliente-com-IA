import { describe, expect, it } from "vitest";
import { instantAt, localDate, localDayRange } from "./time";

const SAO_PAULO = "America/Sao_Paulo";
const NEW_YORK = "America/New_York";

const range = (instant: string, timezone: string) => {
  const { start, end } = localDayRange(new Date(instant), timezone);
  return [start.toISOString(), end.toISOString()];
};

describe("localDayRange", () => {
  it("às 23h de São Paulo ainda é o mesmo dia, embora em UTC já seja o seguinte", () => {
    expect(range("2026-12-25T02:00:00Z", SAO_PAULO)).toEqual([
      "2026-12-24T03:00:00.000Z",
      "2026-12-25T03:00:00.000Z",
    ]);
  });

  it("o mesmo instante cai em dias diferentes conforme o fuso do negócio", () => {
    expect(range("2026-12-24T03:30:00Z", SAO_PAULO)[0]).toBe("2026-12-24T03:00:00.000Z");
    expect(range("2026-12-24T03:30:00Z", "America/Manaus")[0]).toBe("2026-12-23T04:00:00.000Z");
  });

  it("acompanha o horário de verão: dia de 23 h e dia de 25 h", () => {
    expect(range("2026-03-08T12:00:00Z", NEW_YORK)).toEqual([
      "2026-03-08T05:00:00.000Z",
      "2026-03-09T04:00:00.000Z",
    ]);
    expect(range("2026-11-01T12:00:00Z", NEW_YORK)).toEqual([
      "2026-11-01T04:00:00.000Z",
      "2026-11-02T05:00:00.000Z",
    ]);
  });

  it("horário de verão que começa à meia-noite não empurra o fim do dia para a 01:00", () => {
    // Foi assim no Brasil até 2018 e é assim no Chile: o dia abre à 01:00 e tem 23 h.
    expect(range("2018-11-04T15:00:00Z", SAO_PAULO)).toEqual([
      "2018-11-04T03:00:00.000Z",
      "2018-11-05T02:00:00.000Z",
    ]);
  });
});

describe("localDate", () => {
  it("usa o calendário do negócio, não o do servidor", () => {
    expect(localDate(new Date("2027-01-01T01:00:00Z"), SAO_PAULO)).toBe("2026-12-31");
    expect(localDate(new Date("2027-01-01T01:00:00Z"), "UTC")).toBe("2027-01-01");
  });
});

describe("instantAt", () => {
  it("converte o minuto do dia para o instante certo", () => {
    expect(instantAt("2026-12-24", 540, SAO_PAULO).toISOString()).toBe("2026-12-24T12:00:00.000Z");
  });

  it("1440 é a meia-noite do fim do dia, inclusive na virada do ano", () => {
    expect(instantAt("2026-12-31", 1440, SAO_PAULO).toISOString()).toBe("2027-01-01T03:00:00.000Z");
  });

  it("o fim de um dia é o começo do seguinte, mesmo quando a meia-noite não existe", () => {
    const [opening] = range("2018-11-04T15:00:00Z", SAO_PAULO);
    expect(instantAt("2018-11-03", 1440, SAO_PAULO).toISOString()).toBe(opening);
  });

  it("09:00 continua 09:00 no relógio depois da mudança para o horário de verão", () => {
    expect(instantAt("2026-03-07", 540, NEW_YORK).toISOString()).toBe("2026-03-07T14:00:00.000Z");
    expect(instantAt("2026-03-08", 540, NEW_YORK).toISOString()).toBe("2026-03-08T13:00:00.000Z");
  });

  it("não depende do fuso do servidor", () => {
    const original = process.env.TZ;
    try {
      process.env.TZ = "Asia/Tokyo";
      expect(instantAt("2026-12-24", 540, SAO_PAULO).toISOString()).toBe(
        "2026-12-24T12:00:00.000Z",
      );
      expect(range("2026-12-25T02:00:00Z", SAO_PAULO)[0]).toBe("2026-12-24T03:00:00.000Z");
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});
