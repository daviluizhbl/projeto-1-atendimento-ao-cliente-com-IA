import assert from "node:assert/strict";
import { test } from "node:test";
import {
  civilOf,
  clockOf,
  dayFrom,
  easterOf,
  isoOf,
  mondayOf,
  nextWeekday,
  parseClock,
  parseIso,
  shiftMonth,
  weekdayOf,
} from "../src/calendar.ts";

const DAY_MS = 86_400_000;

void test("bate com o calendário do JavaScript em todos os dias de 1900 a 2199", () => {
  const first = Date.UTC(1900, 0, 1) / DAY_MS;
  const last = Date.UTC(2199, 11, 31) / DAY_MS;
  for (let day = first; day <= last; day += 1) {
    const date = new Date(day * DAY_MS);
    const iso = date.toISOString().slice(0, 10);
    if (isoOf(day) !== iso || weekdayOf(day) !== date.getUTCDay() || parseIso(iso) !== day) {
      assert.fail(`${iso}: ${isoOf(day)}, dia da semana ${weekdayOf(day)}`);
    }
  }
});

void test("data que não existe é nula", () => {
  assert.equal(dayFrom(2027, 2, 29), null);
  assert.equal(dayFrom(2027, 4, 31), null);
  assert.equal(dayFrom(2027, 13, 1), null);
  assert.equal(dayFrom(2027, 1, 0), null);
  assert.notEqual(dayFrom(2028, 2, 29), null);
  assert.equal(dayFrom(2100, 2, 29), null);
  assert.throws(() => parseIso("2027-02-30"), RangeError);
  assert.throws(() => parseIso("ontem"), RangeError);
});

void test("a Páscoa cai nos dias publicados", () => {
  const known = {
    2024: "03-31",
    2025: "04-20",
    2026: "04-05",
    2027: "03-28",
    2028: "04-16",
    2038: "04-25",
  };
  for (const [year, date] of Object.entries(known)) {
    assert.equal(isoOf(easterOf(Number(year))), `${year}-${date}`);
  }
});

void test("a semana começa na segunda", () => {
  // 1º de março de 2027 é segunda; 7 é domingo.
  assert.equal(isoOf(mondayOf(parseIso("2027-03-01"))), "2027-03-01");
  assert.equal(isoOf(mondayOf(parseIso("2027-03-07"))), "2027-03-01");
  assert.equal(isoOf(mondayOf(parseIso("2027-03-08"))), "2027-03-08");
});

void test("o próximo dia da semana nunca é o próprio dia", () => {
  const monday = parseIso("2027-03-01");
  assert.equal(isoOf(nextWeekday(1, monday)), "2027-03-08");
  assert.equal(isoOf(nextWeekday(2, monday)), "2027-03-02");
  assert.equal(isoOf(nextWeekday(0, monday)), "2027-03-07");
});

void test("meses viram o ano nos dois sentidos", () => {
  assert.deepEqual(shiftMonth(2027, 12, 1), [2028, 1]);
  assert.deepEqual(shiftMonth(2027, 1, -1), [2026, 12]);
  assert.deepEqual(shiftMonth(2027, 3, 24), [2029, 3]);
});

void test("horas vão e voltam", () => {
  assert.equal(parseClock("15:30"), 930);
  assert.equal(clockOf(930), "15:30");
  assert.equal(clockOf(0), "00:00");
  assert.throws(() => parseClock("24:00"), RangeError);
  assert.throws(() => parseClock("9:00"), RangeError);
});

void test("civilOf desfaz dayFrom", () => {
  assert.deepEqual(civilOf(parseIso("2028-02-29")), { year: 2028, month: 2, dayOfMonth: 29 });
});
