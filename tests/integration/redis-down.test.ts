import { describe, expect, it, vi } from "vitest";
import { POST as staffBook } from "@/app/api/appointments/route";
import { POST as publicBook } from "@/app/api/public/[slug]/appointments/route";
import { POST as confirm } from "@/app/api/public/[slug]/verifications/[id]/confirm/route";
import { POST as sendCode } from "@/app/api/public/[slug]/verifications/route";
import { GET as health } from "@/app/health/route";
import { MAX_FAILURES_PER_ACCOUNT } from "@/server/modules/auth/login-throttle";
import { fakeProvider } from "@/server/modules/messaging/fake-provider";
import { CODES_PER_PHONE } from "@/server/modules/public-page/phone-verification";
import { signIn, slot } from "../support/api";
import {
  adminDb,
  createBusiness,
  createMember,
  createOpenBusiness,
  PASSWORD,
  uniquePhone,
} from "../support/fixtures";
import { attemptLogin, call, request, uniqueIp } from "../support/http";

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

  it("a equipe e o cliente marcam, e o limite de códigos continua valendo", async () => {
    const { tenantId, tenant, service } = await createOpenBusiness();
    const params = { slug: tenant.slug };
    const wish = (clock: string) => ({
      serviceId: service.id,
      startsAt: slot(clock),
      customerName: "Bia",
    });
    const startedAt = performance.now();
    const cookie = await signIn(tenantId);
    expect((await call(staffBook, "POST", { cookie, body: wish("10:00") })).status).toBe(201);

    const send = vi.spyOn(fakeProvider, "send");
    const phone = uniquePhone();
    const asked = await call(sendCode, "POST", { params, body: { phone } });
    const content = send.mock.lastCall?.[0].content;
    const code = content?.kind === "verification_code" ? content.code : "";
    const confirmed = await call(confirm, "POST", {
      params: { ...params, id: asked.body.id },
      body: { code },
    });
    const visit = confirmed.headers.get("set-cookie")?.split(";")[0];
    const booking = { params, cookie: visit, body: wish("11:00") };
    expect((await call(publicBook, "POST", booking)).status).toBe(201);
    expect(performance.now() - startedAt).toBeLessThan(5_000);
    expect(await adminDb.appointment.count({ where: { tenantId } })).toBe(2);

    const answers = [];
    for (let count = 1; count <= CODES_PER_PHONE.points; count++) {
      answers.push((await call(sendCode, "POST", { params, body: { phone } })).status);
    }
    expect(answers).toEqual([201, 201, 201, 201, 429]);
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
