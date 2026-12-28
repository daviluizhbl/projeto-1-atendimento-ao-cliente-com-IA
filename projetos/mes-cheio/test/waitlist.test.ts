import assert from "node:assert/strict";
import { test } from "node:test";
import type { Service } from "../src/shop.ts";
import { isBefore, isOpen, turnedDown, type Offer, type Wait } from "../src/waitlist.ts";

const service: Service = {
  id: "corte",
  name: "Corte",
  minutes: 30,
  cents: 5_000,
  before: 0,
  after: 0,
  notice: 0,
  reach: 30,
};
const waiting = (id: string, others: Partial<Wait> = {}): Wait => ({
  id,
  customerId: "ana",
  service,
  professionalId: null,
  from: 0,
  until: 1_000,
  status: "waiting",
  createdAt: 10,
  ...others,
});
const offered = (waitId: string, status: Offer["status"]): Offer => ({
  id: `${waitId}-${status}`,
  waitId,
  professionalId: "rita",
  startsAt: 100,
  endsAt: 200,
  status,
  expiresAt: 50,
  wasSeen: true,
});

void test("quem chegou antes está na frente, e o empate se resolve sempre do mesmo jeito", () => {
  const [first, second] = [waiting("b", { createdAt: 5 }), waiting("a", { createdAt: 6 })];
  assert.deepEqual([isBefore(first, second), isBefore(second, first)], [true, false]);
  const [a, b] = [waiting("a"), waiting("b")];
  assert.deepEqual([isBefore(a, b), isBefore(b, a), isBefore(a, a)], [true, false, false]);
});

void test("o que a pessoa não quis vale para todas as esperas que ela mantém", () => {
  const kept = waiting("uma");
  const waits = [
    kept,
    waiting("outra", { status: "offered" }),
    waiting("encerrada", { status: "expired" }),
    waiting("alheia", { customerId: "bia" }),
  ];
  assert.deepEqual(waits.map(isOpen), [true, true, false, true]);
  const offers = [
    offered("uma", "expired"),
    offered("outra", "declined"),
    offered("outra", "pending"),
    offered("encerrada", "declined"),
    offered("alheia", "declined"),
  ];
  assert.deepEqual(
    turnedDown(kept, waits, offers).map(({ id }) => id),
    ["uma-expired", "outra-declined"],
  );
});
