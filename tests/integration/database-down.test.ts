import { expect, it, vi } from "vitest";
import { GET as health } from "@/app/health/route";
import { attemptLogin, request } from "../support/http";

vi.hoisted(() => {
  process.env.DATABASE_URL = "postgresql://agendaia_app:segredo@127.0.0.1:1/agendaia_test";
});

it("com o banco fora, /health responde 503 e o login falha sem expor detalhe", async () => {
  const response = await health(request("GET"));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    status: "down",
    checks: { database: "down", redis: "ok", queue: "down" },
  });

  const login = await attemptLogin("ana@exemplo.test", "qualquer");
  expect(login.status).toBe(500);
  expect(await login.text()).not.toMatch(/segredo|127\.0\.0\.1|agendaia_app/);
});
