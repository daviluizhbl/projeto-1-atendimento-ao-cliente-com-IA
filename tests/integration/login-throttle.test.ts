import { describe, expect, it } from "vitest";
import {
  MAX_FAILURES_PER_ACCOUNT,
  MAX_FAILURES_PER_IP,
} from "@/server/modules/auth/login-throttle";
import { getRedis } from "@/server/platform/redis";
import { createBusiness, createMember, PASSWORD } from "../support/fixtures";
import { attemptLogin, uniqueIp } from "../support/http";

async function createLogin() {
  const { tenantId } = await createBusiness();
  return (await createMember(tenantId)).user.email;
}

/** Erra a senha `count` vezes, uma depois da outra. */
async function fail(count: number, email: string, ip: string) {
  const statuses = [];
  while (statuses.length < count) {
    statuses.push((await attemptLogin(email, "errada", ip)).status);
  }
  return statuses;
}

const failAtOnce = (count: number, email: string, ip: string) =>
  Promise.all(Array.from({ length: count }, () => attemptLogin(email, "errada", ip)));

describe("limite de tentativas de login", () => {
  it("bloqueia a conta depois de 5 erros, mesmo com a senha certa em seguida", async () => {
    const [email, ip] = [await createLogin(), uniqueIp()];
    expect(await fail(MAX_FAILURES_PER_ACCOUNT, email, ip)).toEqual([401, 401, 401, 401, 401]);

    const blocked = await attemptLogin(email, PASSWORD, ip);
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(14 * 60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
  });

  it("tentativas simultâneas não furam o limite", async () => {
    const [email, ip] = [await createLogin(), uniqueIp()];
    const responses = await failAtOnce(20, email, ip);
    const checked = responses.filter(({ status }) => status === 401);
    expect(checked).toHaveLength(MAX_FAILURES_PER_ACCOUNT);
  });

  it("errar a senha de alguém não tranca essa pessoa para fora", async () => {
    const email = await createLogin();
    await failAtOnce(10, email, uniqueIp());
    expect((await attemptLogin(email, PASSWORD, uniqueIp())).status).toBe(204);
  });

  it("acertar a senha zera a contagem", async () => {
    const [email, ip] = [await createLogin(), uniqueIp()];
    for (const round of [1, 2, 3]) {
      await fail(MAX_FAILURES_PER_ACCOUNT - 1, email, ip);
      expect((await attemptLogin(email, PASSWORD, ip)).status, `rodada ${round}`).toBe(204);
    }
  });

  it("limita quem testa muitos e-mails a partir do mesmo endereço", async () => {
    const ip = uniqueIp();
    const emails = Array.from({ length: MAX_FAILURES_PER_IP }, (_, i) => `alvo-${i}@exemplo.test`);
    const responses = await Promise.all(emails.map((email) => attemptLogin(email, "x", ip)));
    expect(new Set(responses.map(({ status }) => status))).toEqual(new Set([401]));
    expect((await attemptLogin("mais-um@exemplo.test", "x", ip)).status).toBe(429);
  });

  it("insistir em uma conta já barrada não tranca os outros da mesma rede", async () => {
    const [stubborn, colleague, ip] = [await createLogin(), await createLogin(), uniqueIp()];
    await failAtOnce(MAX_FAILURES_PER_IP + 10, stubborn, ip);
    expect((await attemptLogin(colleague, PASSWORD, ip)).status).toBe(204);
  });

  it("não guarda e-mail no Redis", async () => {
    const email = await createLogin();
    await attemptLogin(email, "errada");
    const keys = await getRedis().keys("*");
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join()).not.toContain("@");
  });
});
