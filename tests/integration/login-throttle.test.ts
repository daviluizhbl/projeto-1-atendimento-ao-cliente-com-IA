import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GET as alerts } from "@/app/api/alerts/route";
import { DELETE as dismiss } from "@/app/api/auth/attack-warning/route";
import { POST as confirmReset } from "@/app/api/auth/password-reset/confirm/route";
import {
  ADDRESSES_OF_AN_ATTACK,
  MAX_FAILURES_PER_ACCOUNT,
  MAX_FAILURES_PER_IP,
} from "@/server/modules/auth/login-throttle";
import { sendResetLink } from "@/server/modules/auth/password-reset";
import { fakeEmailProvider } from "@/server/modules/email/fake-provider";
import { sha256 } from "@/server/platform/crypto";
import { clientIp } from "@/server/platform/http/client-ip";
import { getLogger } from "@/server/platform/logging/logger";
import { getRedis } from "@/server/platform/redis";
import { createBusiness, createMember, PASSWORD } from "../support/fixtures";
import { attemptLogin, call, sessionCookieFor, uniqueIp } from "../support/http";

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

describe("conta atacada de muitos endereços", () => {
  /** O Redis é o mesmo de outros testes ao mesmo tempo: só se olha a chave desta conta. */
  async function wasNoted(email: string, ip: string): Promise<boolean> {
    const network = clientIp(new Headers({ "x-forwarded-for": ip }), 1);
    return (await getRedis().exists(`login:seen:${sha256(`${email}|${network}`)}`)) === 1;
  }

  /** A anotação não segura a resposta do login: cada tentativa espera a sua ser feita. */
  async function failFrom(ips: string[], email: string): Promise<void> {
    for (const ip of ips) {
      expect((await attemptLogin(email, "errada", ip)).status).toBe(401);
      await vi.waitFor(async () => expect(await wasNoted(email, ip)).toBe(true));
    }
  }
  const newAddresses = (count: number) => Array.from({ length: count }, () => uniqueIp());
  const isWarned = async (cookie: string) =>
    (await call(alerts, "GET", { cookie })).body.isUnderAttack;

  async function createStaff() {
    const { tenantId } = await createBusiness();
    const { user } = await createMember(tenantId, { role: "staff" });
    return { ...user, tenantId, cookie: await sessionCookieFor(user.email) };
  }

  it("avisa só a pessoa atacada, que continua entrando", async () => {
    const warn = vi.spyOn(getLogger(), "warn").mockImplementation(() => undefined);
    const target = await createStaff();
    const colleague = (await createMember(target.tenantId)).user;
    const [first = "", ...others] = newAddresses(ADDRESSES_OF_AN_ATTACK - 1);
    await failFrom([first, ...others], target.email);
    // Insistir do mesmo lugar é de quem esqueceu a senha: não soma.
    await fail(2, target.email, first);
    expect(await isWarned(target.cookie)).toBe(false);
    expect(warn).not.toHaveBeenCalled();

    await failFrom(newAddresses(1), target.email);
    await vi.waitFor(async () => expect(await isWarned(target.cookie)).toBe(true));
    expect(await isWarned(await sessionCookieFor(colleague.email))).toBe(false);
    expect((await attemptLogin(target.email, PASSWORD, uniqueIp())).status).toBe(204);

    // Um registro por ataque, e só com o ID de quem é a conta.
    await failFrom(newAddresses(2), target.email);
    expect(warn.mock.calls).toEqual([[{ userId: target.id }, expect.any(String)]]);
    warn.mockRestore();
  });

  it("sai quando a pessoa diz que viu, e volta só com outros tantos endereços novos", async () => {
    const target = await createStaff();
    const known = newAddresses(ADDRESSES_OF_AN_ATTACK);
    await failFrom(known, target.email);
    await vi.waitFor(async () => expect(await isWarned(target.cookie)).toBe(true));
    expect((await call(dismiss, "DELETE", {})).status).toBe(401);
    expect(await isWarned(target.cookie)).toBe(true);
    expect((await call(dismiss, "DELETE", { cookie: target.cookie })).status).toBe(204);
    expect(await isWarned(target.cookie)).toBe(false);

    for (const ip of known) await fail(1, target.email, ip);
    await failFrom(newAddresses(ADDRESSES_OF_AN_ATTACK - 1), target.email);
    expect(await isWarned(target.cookie)).toBe(false);
    await failFrom(newAddresses(1), target.email);
    await vi.waitFor(async () => expect(await isWarned(target.cookie)).toBe(true));
  });

  it("ataque que demora a se completar: o aviso dura um dia a partir dele, e não do primeiro erro", async () => {
    const target = await createStaff();
    await failFrom(newAddresses(ADDRESSES_OF_AN_ATTACK - 1), target.email);
    const count = `login:addresses:${sha256(target.email)}`;
    // O primeiro erro foi há quase um dia: falta um minuto para a contagem recomeçar.
    await getRedis().expire(count, 60);
    await failFrom(newAddresses(1), target.email);
    await vi.waitFor(async () => expect(await getRedis().ttl(count)).toBeGreaterThan(23 * 3600));
    expect(await isWarned(target.cookie)).toBe(true);
  });

  it("trocar a senha também o tira", async () => {
    const target = await createStaff();
    await failFrom(newAddresses(ADDRESSES_OF_AN_ATTACK), target.email);
    await vi.waitFor(async () => expect(await isWarned(target.cookie)).toBe(true));

    const send = vi.spyOn(fakeEmailProvider, "send").mockResolvedValue();
    await sendResetLink(target.email);
    const token = send.mock.lastCall?.[0].content.url.split("#")[1];
    const password = "uma-senha-nova-e-longa";
    const changed = await call(confirmReset, "POST", { body: { token, password } });
    expect(changed.status).toBe(204);
    expect(await isWarned(await sessionCookieFor(target.email, password))).toBe(false);
    send.mockRestore();
  });

  it("de quem não tem conta não se guarda nada: ninguém enche o Redis com e-mails inventados", async () => {
    const [nobody, ips] = [`ninguem-${randomUUID()}@exemplo.test`, newAddresses(3)];
    for (const ip of ips) await fail(1, nobody, ip);
    // Uma conta de verdade, por último: quando a dela aparece, as outras já teriam aparecido.
    await failFrom(newAddresses(1), (await createStaff()).email);
    expect(await Promise.all(ips.map((ip) => wasNoted(nobody, ip)))).toEqual([false, false, false]);
  });
});
