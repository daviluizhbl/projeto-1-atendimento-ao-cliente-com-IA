import { describe, expect, it, vi } from "vitest";
import { GET as health } from "@/app/health/route";
import { MAX_FAILURES_PER_ACCOUNT } from "@/server/modules/auth/login-throttle";
import { createBusiness, createMember, PASSWORD } from "../support/fixtures";
import { attemptLogin, request, uniqueIp } from "../support/http";

vi.hoisted(() => {
  // Porta em que ninguém responde. Precisa vir antes de qualquer módulo ler o ambiente.
  process.env.REDIS_URL = "redis://127.0.0.1:1";
});

describe("com o Redis fora do ar", () => {
  it("/health avisa que está degradado, mas continua 200: o painel funciona", async () => {
    const response = await health(request("GET"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "degraded",
      checks: { database: "ok", redis: "down" },
    });
  });

  it("o login funciona, sem espera longa", async () => {
    const { tenantId } = await createBusiness();
    const { user } = await createMember(tenantId);
    const startedAt = performance.now();
    expect((await attemptLogin(user.email, PASSWORD)).status).toBe(204);
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  });

  it("o limite de tentativas continua valendo", async () => {
    const ip = uniqueIp();
    const responses = [];
    for (let attempt = 0; attempt <= MAX_FAILURES_PER_ACCOUNT; attempt++) {
      responses.push((await attemptLogin("alvo@exemplo.test", "errada", ip)).status);
    }
    expect(responses).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
