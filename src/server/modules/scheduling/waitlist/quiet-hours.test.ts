import { describe, expect, it } from "vitest";
import { instantAt } from "@/lib/time";
import { endOfQuiet } from "./quiet-hours";

const timezone = "America/Sao_Paulo";
const at = (date: string, clock: string) => {
  const [hours = 0, minutes = 0] = clock.split(":").map(Number);
  return instantAt(date, hours * 60 + minutes, timezone);
};

describe("endOfQuiet", () => {
  const night = { timezone, quietFromMinute: 22 * 60, quietUntilMinute: 8 * 60 };
  it.each([
    ["21:59", null],
    ["22:00", at("2027-03-02", "08:00")],
    ["23:59", at("2027-03-02", "08:00")],
    ["00:00", at("2027-03-01", "08:00")],
    ["07:59", at("2027-03-01", "08:00")],
    ["08:00", null],
    ["15:00", null],
  ])("das 22h às 8h, às %s", (clock, end) => {
    expect(endOfQuiet(night, at("2027-03-01", clock))).toEqual(end);
  });

  const nap = { timezone, quietFromMinute: 12 * 60, quietUntilMinute: 14 * 60 };
  it.each([
    ["11:59", null],
    ["12:00", at("2027-03-01", "14:00")],
    ["14:00", null],
  ])("das 12h às 14h, às %s", (clock, end) => {
    expect(endOfQuiet(nap, at("2027-03-01", clock))).toEqual(end);
  });

  it("começo e fim iguais: não há silêncio", () => {
    const none = { timezone, quietFromMinute: 0, quietUntilMinute: 0 };
    expect(endOfQuiet(none, at("2027-03-01", "03:00"))).toBeNull();
  });
});
