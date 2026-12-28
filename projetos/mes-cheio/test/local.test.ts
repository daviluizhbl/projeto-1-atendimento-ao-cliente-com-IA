import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  clockOf,
  datesFrom,
  daysBetween,
  instantOf,
  localOf,
  shortDate,
} from "../src/local.ts";
import { DAY, HOUR } from "../src/timeline.ts";

const inSaoPaulo = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  dateStyle: "short",
  timeStyle: "short",
});

void test("bate com o fuso do sistema, hora a hora, por dois anos", () => {
  const start = Date.UTC(2026, 0, 1);
  for (let hour = 0; hour < 2 * 365 * 24; hour += 1) {
    const instant = start + hour * HOUR + 17 * 60_000;
    const { date, minute, weekday } = localOf(instant);
    const [day = "", time = ""] = inSaoPaulo.format(instant).split(" ");
    assert.equal(`${date} ${clockOf(minute)}`, `${day} ${time}`);
    assert.equal(weekday, new Date(`${day}T12:00:00Z`).getUTCDay());
    assert.equal(instantOf(date, minute), instant);
  }
});

void test("contas de calendário", () => {
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(daysBetween("2027-03-01", "2027-04-01"), 31);
  assert.deepEqual(datesFrom("2027-03-30", "2027-04-01"), [
    "2027-03-30",
    "2027-03-31",
    "2027-04-01",
  ]);
  assert.deepEqual(datesFrom("2027-04-02", "2027-04-01"), []);
  assert.equal(shortDate("2027-12-24"), "24/12");
  assert.equal(instantOf("2027-03-01", 1440), instantOf("2027-03-02", 0));
  assert.equal(instantOf("2027-03-02", 0) - instantOf("2027-03-01", 0), DAY);
});
