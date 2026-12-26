import { describe, expect, it, vi } from "vitest";
import { POST as staffBook } from "@/app/api/appointments/route";
import { POST as reply } from "@/app/api/conversations/[id]/messages/route";
import { GET as readConversation } from "@/app/api/conversations/[id]/route";
import { GET as listConversations } from "@/app/api/conversations/route";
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
import { storedEvents } from "../support/scheduling";
import { deliver } from "../support/webhook";
import { inboundWebhook } from "../support/whatsapp";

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
    const body = { ...wish("11:00"), expectedPriceCents: service.priceCents };
    const booking = { params, cookie: visit, body };
    expect((await call(publicBook, "POST", booking)).status).toBe(201);
    expect(performance.now() - startedAt).toBeLessThan(5_000);
    expect(await adminDb.appointment.count({ where: { tenantId } })).toBe(2);

    const answers = [];
    for (let count = 1; count <= CODES_PER_PHONE.points; count++) {
      answers.push((await call(sendCode, "POST", { params, body: { phone } })).status);
    }
    expect(answers).toEqual([201, 201, 201, 201, 429]);
  });

  it("a mensagem do cliente fica guardada, e a equipe lê e responde", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const phone = uniquePhone();
    const notification = inboundWebhook(channel.externalId, { phone: phone.slice(1), text: "Oi" });
    const startedAt = performance.now();
    expect((await deliver(notification)).status).toBe(200);
    expect((await deliver(notification, { signature: "sha256=falsa" })).status).toBe(401);

    const cookie = await signIn(tenantId, { role: "admin" });
    const { conversations } = (await call(listConversations, "GET", { cookie })).body;
    expect(conversations).toMatchObject([{ customer: { phone }, lastMessage: { text: "Oi" } }]);
    const params = { id: conversations[0].id };
    const { body: opened } = await call(readConversation, "GET", { cookie, params });
    const { lastReceivedId } = opened.conversation;
    const answer = { cookie, params, body: { text: "Oi, Bia!", lastReceivedId } };
    expect((await call(reply, "POST", answer)).status).toBe(201);
    expect(performance.now() - startedAt).toBeLessThan(5_000);
    // Os dois esperam no banco até o worker ter o Redis de volta.
    expect(await storedEvents(tenantId)).toMatchObject([
      { type: "conversation.received", status: "pending" },
      { type: "message.queued", status: "pending" },
    ]);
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
