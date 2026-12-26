import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as Heartbeat from "./heartbeat";

let heartbeat: typeof Heartbeat;

beforeEach(async () => {
  // Uma pasta só deste teste: na de sempre pode haver um worker de verdade batendo.
  vi.stubEnv("TMPDIR", mkdtempSync(join(tmpdir(), "agendaia-heartbeat-")));
  vi.resetModules();
  heartbeat = await import("./heartbeat");
});

afterEach(() => vi.unstubAllEnvs());

it("sem nenhuma varredura, o worker não está bem", () => {
  expect(heartbeat.isBeating()).toBe(false);
});

it("vale por um minuto depois da última varredura", () => {
  heartbeat.beat();
  const now = Date.now();
  expect(heartbeat.isBeating(now)).toBe(true);
  expect(heartbeat.isBeating(now + 59_000)).toBe(true);
  expect(heartbeat.isBeating(now + 61_000)).toBe(false);
});
