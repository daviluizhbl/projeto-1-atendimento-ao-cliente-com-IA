import { describe, expect, it } from "vitest";
import { instantAt } from "@/lib/time";
import {
  busyTimeOn,
  isFree,
  MINUTE_MS,
  occupiedRange,
  slotsBetween,
  type Agenda,
  type Visit,
  type WeeklyInterval,
} from "./availability";

const SAO_PAULO = "America/Sao_Paulo";
const THURSDAY = "2027-03-04";
const FRIDAY = "2027-03-05";
const SATURDAY = "2027-03-06";

const minute = (clock: string): number => {
  const [hours = 0, minutes = 0] = clock.split(":").map(Number);
  return hours * 60 + minutes;
};

/** "09:00-12:00 13:00-18:00" em todos os dias informados. */
const weekly = (hours: string, weekdays = [0, 1, 2, 3, 4, 5, 6]): WeeklyInterval[] =>
  weekdays.flatMap((weekday) =>
    hours
      .split(" ")
      .filter(Boolean)
      .map((pair) => {
        const [start = "", end = ""] = pair.split("-");
        return { weekday, startMinute: minute(start), endMinute: minute(end) };
      }),
  );

const at = (date: string, clock: string, timezone = SAO_PAULO): number =>
  instantAt(date, minute(clock), timezone).getTime();

const busy = (date: string, start: string, end: string) => ({
  start: at(date, start),
  end: at(date, end),
});

const agenda = (overrides: Partial<Agenda> = {}): Agenda => ({
  professionalId: "rita",
  timezone: SAO_PAULO,
  openingHours: weekly("09:00-12:00"),
  closedDates: new Set(),
  shifts: weekly("00:00-24:00"),
  breaks: [],
  busy: [],
  ...overrides,
});

const visit = (durationMinutes: number, before = 0, after = 0): Visit => ({
  durationMinutes,
  bufferBeforeMinutes: before,
  bufferAfterMinutes: after,
});

/** Horas de relógio dos inícios possíveis no dia. */
function clocks(target: Agenda, service: Visit, step = 30, date = THURSDAY): string[] {
  const format = new Intl.DateTimeFormat("pt-BR", {
    timeZone: target.timezone,
    hour: "2-digit",
    minute: "2-digit",
  });
  return slotsBetween(target, service, { from: date, to: date }, step).map((start) =>
    format.format(start),
  );
}

describe("horários possíveis", () => {
  it("vão da abertura até o último em que o atendimento ainda cabe", () => {
    expect(clocks(agenda(), visit(60))).toEqual(["09:00", "09:30", "10:00", "10:30", "11:00"]);
  });

  it("exigem negócio aberto e profissional de turno ao mesmo tempo", () => {
    const late = agenda({
      openingHours: weekly("09:00-11:00"),
      shifts: weekly("10:00-20:00"),
    });
    expect(clocks(late, visit(30))).toEqual(["10:00", "10:30"]);
  });

  it("não existem em dia sem funcionamento, sem turno ou de feriado", () => {
    const weekend = weekly("09:00-12:00", [0, 6]);
    expect(clocks(agenda({ openingHours: weekend }), visit(30))).toEqual([]);
    expect(clocks(agenda({ shifts: weekend }), visit(30))).toEqual([]);
    expect(clocks(agenda({ closedDates: new Set([THURSDAY]) }), visit(30))).toEqual([]);
  });

  it("não invadem a pausa, e a grade recomeça quando ela termina", () => {
    const withLunch = agenda({
      openingHours: weekly("11:00-15:00"),
      breaks: weekly("12:00-13:10"),
    });
    expect(clocks(withLunch, visit(45))).toEqual(["11:00", "13:10", "13:40", "14:10"]);
  });

  it("desviam do que já está marcado e aceitam encostar nele", () => {
    const booked = agenda({ busy: [busy(THURSDAY, "10:00", "10:30")] });
    expect(clocks(booked, visit(60))).toEqual(["09:00", "10:30", "11:00"]);
  });

  it("um bloqueio que começou dias antes ainda vale", () => {
    const away = { start: at("2027-03-01", "08:00"), end: at(THURSDAY, "11:00") };
    expect(clocks(agenda({ busy: [away] }), visit(30))).toEqual(["11:00", "11:30"]);
  });

  it("não existem para um atendimento maior que qualquer janela", () => {
    expect(clocks(agenda(), visit(181))).toEqual([]);
  });

  it("valem para cada data do período, com as folgas no meio", () => {
    const weekdays = agenda({ openingHours: weekly("09:00-10:00", [4, 5]) });
    const slots = slotsBetween(weekdays, visit(60), { from: THURSDAY, to: SATURDAY }, 30);
    expect(slots).toEqual([at(THURSDAY, "09:00"), at(FRIDAY, "09:00")]);
  });
});

describe("intervalos antes e depois do atendimento", () => {
  it("contam como trabalho: cabem no expediente", () => {
    expect(clocks(agenda(), visit(60, 15, 15), 15)).toEqual([
      "09:15",
      "09:30",
      "09:45",
      "10:00",
      "10:15",
      "10:30",
      "10:45",
    ]);
  });

  it("não encostam na pausa nem no atendimento vizinho", () => {
    const target = agenda({
      openingHours: weekly("09:00-13:00"),
      breaks: weekly("12:00-13:00"),
      busy: [busy(THURSDAY, "10:00", "10:30")],
    });
    expect(clocks(target, visit(30, 0, 10), 10)).toEqual([
      "09:00",
      "09:10",
      "09:20",
      "10:30",
      "10:40",
      "10:50",
      "11:00",
      "11:10",
      "11:20",
    ]);
  });
});

describe("expediente que vira a meia-noite", () => {
  const nightShift = agenda({
    openingHours: [...weekly("20:00-24:00", [5]), ...weekly("00:00-02:00", [6])],
  });

  it("aceita atendimento que começa em um dia e termina no outro", () => {
    expect(clocks(nightShift, visit(60), 60, FRIDAY)).toEqual(["20:00", "21:00", "22:00", "23:00"]);
    expect(clocks(nightShift, visit(90), 30, FRIDAY).slice(-2)).toEqual(["23:00", "23:30"]);
    expect(clocks(nightShift, visit(90), 30, SATURDAY)).toEqual(["00:00", "00:30"]);
  });

  it("feriado no dia seguinte fecha a virada", () => {
    const holiday = { ...nightShift, closedDates: new Set([SATURDAY]) };
    expect(clocks(holiday, visit(90), 30, FRIDAY).slice(-1)).toEqual(["22:30"]);
  });

  it("o começo do dia seguinte também ocupa quem termina na véspera", () => {
    const booked = { ...nightShift, busy: [busy(SATURDAY, "00:00", "00:30")] };
    expect(clocks(booked, visit(90), 30, FRIDAY).slice(-1)).toEqual(["22:30"]);
  });
});

describe("horário de verão", () => {
  const NEW_YORK = "America/New_York";
  const overnight = agenda({ timezone: NEW_YORK, openingHours: weekly("00:00-05:00") });

  it("na noite de 23 h, a hora que não existe não é oferecida", () => {
    expect(clocks(overnight, visit(60), 60, "2027-03-14")).toEqual([
      "00:00",
      "01:00",
      "03:00",
      "04:00",
    ]);
  });

  it("na noite de 25 h, a hora repetida é oferecida duas vezes", () => {
    expect(clocks(overnight, visit(60), 60, "2027-11-07")).toEqual([
      "00:00",
      "01:00",
      "01:00",
      "02:00",
      "03:00",
      "04:00",
    ]);
  });
});

describe("isFree", () => {
  it("aceita minuto fora da grade, mas nunca fora do tempo livre", () => {
    const booked = agenda({ busy: [busy(THURSDAY, "10:00", "10:30")] });
    const isFreeBetween = (start: string, end: string) =>
      isFree(booked, busy(THURSDAY, start, end));
    expect(isFreeBetween("09:07", "09:37")).toBe(true);
    expect(isFreeBetween("09:31", "10:01")).toBe(false);
    expect(isFreeBetween("08:59", "09:29")).toBe(false);
    expect(isFreeBetween("11:31", "12:01")).toBe(false);
  });

  it("acompanha o turno que vira a noite", () => {
    const night = agenda({
      openingHours: weekly("00:00-24:00"),
      shifts: weekly("00:00-02:00 18:00-24:00"),
    });
    const isFreeUntil = (end: string) =>
      isFree(night, { start: at(THURSDAY, "23:00"), end: at(FRIDAY, end) });
    expect(isFreeUntil("02:00")).toBe(true);
    expect(isFreeUntil("02:01")).toBe(false);
  });
});

describe("busyTimeOn", () => {
  it("soma o que cai no dia, sem contar duas vezes o que se sobrepõe", () => {
    const target = agenda({
      busy: [
        busy(THURSDAY, "09:00", "10:00"),
        busy(THURSDAY, "09:30", "11:00"),
        { start: at(THURSDAY, "23:00"), end: at(FRIDAY, "01:00") },
      ],
    });
    expect(busyTimeOn(target, THURSDAY)).toBe(180 * MINUTE_MS);
    expect(busyTimeOn(target, FRIDAY)).toBe(60 * MINUTE_MS);
  });
});

describe("contra uma implementação ingênua, minuto a minuto", () => {
  /** Gerador com semente: os mesmos cenários em toda execução. */
  function randomFrom(seed: number) {
    let state = seed;
    return (limit: number): number => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * limit);
    };
  }

  function randomAgenda(random: (limit: number) => number): Agenda {
    const intervals = (count: number) =>
      Array.from({ length: count }, () => {
        const startMinute = random(280) * 5;
        return {
          weekday: random(7),
          startMinute,
          endMinute: Math.min(1440, startMinute + 5 + random(200) * 5),
        };
      });
    return agenda({
      openingHours: [...weekly("06:00-24:00"), ...intervals(5)],
      closedDates: new Set(random(4) === 0 ? [FRIDAY] : []),
      shifts: intervals(14),
      breaks: intervals(6),
      busy: Array.from({ length: 6 }, () => {
        const start = at(THURSDAY, "00:00") + random(3 * 288) * 5 * MINUTE_MS;
        return { start, end: start + (5 + random(60) * 5) * MINUTE_MS };
      }),
    });
  }

  /**
   * O instante está em horário de trabalho e ninguém o ocupa. Não usa as funções de fuso do
   * motor: em 2027 São Paulo está sempre três horas atrás de UTC.
   */
  function isFreeAt(target: Agenda, instant: number): boolean {
    const local = new Date(instant - 3 * 60 * MINUTE_MS);
    const minuteOfDay = local.getUTCHours() * 60 + local.getUTCMinutes();
    const covers = (interval: WeeklyInterval) =>
      interval.weekday === local.getUTCDay() &&
      interval.startMinute <= minuteOfDay &&
      minuteOfDay < interval.endMinute;
    return (
      !target.closedDates.has(local.toISOString().slice(0, 10)) &&
      target.openingHours.some(covers) &&
      target.shifts.some(covers) &&
      !target.breaks.some(covers) &&
      !target.busy.some(({ start, end }) => start <= instant && instant < end)
    );
  }

  function naivelyFits(target: Agenda, startsAt: number, service: Visit): boolean {
    const { start, end } = occupiedRange(startsAt, service);
    for (let instant = start; instant < end; instant += 5 * MINUTE_MS) {
      if (!isFreeAt(target, instant)) return false;
    }
    return true;
  }

  it("as duas concordam em 200 agendas sorteadas", () => {
    const random = randomFrom(20270304);
    const [first, last] = [at(THURSDAY, "00:00"), at(SATURDAY, "00:00")];
    let found = 0;
    for (let round = 0; round < 200; round++) {
      const target = randomAgenda(random);
      const service = visit(5 + random(24) * 5, random(4) * 5, random(4) * 5);
      const expected = [];
      for (let start = first; start < last; start += 5 * MINUTE_MS) {
        if (naivelyFits(target, start, service)) expected.push(start);
      }
      found += expected.length;

      // Com passo de 5 min e tudo múltiplo de 5, a grade contém todos os inícios possíveis.
      const slots = slotsBetween(target, service, { from: THURSDAY, to: FRIDAY }, 5);
      expect(slots, `agenda ${round}`).toEqual(expected);

      const anyStart = first + random(576) * 5 * MINUTE_MS;
      expect(isFree(target, occupiedRange(anyStart, service)), `agenda ${round}`).toBe(
        expected.includes(anyStart),
      );
    }
    // Sem horário livre nenhum, a comparação não provaria nada.
    expect(found).toBeGreaterThan(1_000);
  });
});
