import { expect, it } from "vitest";
import { createCircuitBreaker } from "./circuit-breaker";

it("cinco falhas seguidas abrem por um minuto; depois, uma falha basta e um acerto fecha", () => {
  let now = 0;
  const breaker = createCircuitBreaker(() => now);
  for (let failure = 0; failure < 4; failure += 1) breaker.failed();
  expect(breaker.isOpen()).toBe(false);
  breaker.succeeded();
  for (let failure = 0; failure < 4; failure += 1) breaker.failed();
  expect(breaker.isOpen()).toBe(false);

  breaker.failed();
  expect(breaker.isOpen()).toBe(true);
  now = 59_999;
  expect(breaker.isOpen()).toBe(true);
  now = 60_000;
  expect(breaker.isOpen()).toBe(false);

  breaker.failed();
  expect(breaker.isOpen()).toBe(true);
  now = 120_000;
  breaker.succeeded();
  breaker.failed();
  expect(breaker.isOpen()).toBe(false);
});
