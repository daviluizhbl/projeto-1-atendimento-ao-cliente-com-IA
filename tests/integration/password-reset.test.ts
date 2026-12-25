import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as me } from "@/app/api/auth/me/route";
import { POST as confirm } from "@/app/api/auth/password-reset/confirm/route";
import { POST as ask } from "@/app/api/auth/password-reset/route";
import {
  RESETS_PER_ACCOUNT,
  resetPassword,
  sendResetLink,
} from "@/server/modules/auth/password-reset";
import { fakeEmailProvider } from "@/server/modules/email/fake-provider";
import type { OutboundEmail } from "@/server/modules/email/provider";
import { getEnv } from "@/server/platform/config/env";
import { adminDb, createBusiness, createMember, PASSWORD } from "../support/fixtures";
import { attemptLogin, call, sessionCookieFor, uniqueIp } from "../support/http";
import { untilBlocking } from "../support/locks";

const NEW_PASSWORD = "outra-senha-bem-longa";
const sent: OutboundEmail[] = [];
let email: string;
let userId: string;

beforeEach(async () => {
  sent.length = 0;
  vi.spyOn(fakeEmailProvider, "send").mockImplementation((message) => {
    sent.push(message);
    return Promise.resolve();
  });
  const { user } = await createMember((await createBusiness()).tenantId);
  [email, userId] = [user.email, user.id];
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

const askFor = (address: string, ip?: string) =>
  call(ask, "POST", { body: { email: address }, ip });
const emailed = () => vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
const tokenIn = (url = ""): string => url.split("#")[1] ?? "";
const lastToken = (): string => tokenIn(sent.at(-1)?.content.url);
const confirmWith = (token: string, password = NEW_PASSWORD) =>
  call(confirm, "POST", { body: { token, password } });

describe("senha esquecida", () => {
  it("o link chega por e-mail, troca a senha e derruba quem estava dentro", async () => {
    const cookie = await sessionCookieFor(email);
    expect((await askFor(` ${email.toUpperCase()} `)).status).toBe(204);
    await emailed();
    const token = lastToken();
    expect(sent).toMatchObject([{ to: email, content: { kind: "password_reset" } }]);
    expect(sent[0]?.content.url).toBe(`${getEnv().APP_URL}/redefinir-senha#${token}`);
    expect(JSON.stringify(await adminDb.passwordReset.findMany())).not.toContain(token);

    expect((await confirmWith(token)).status).toBe(204);
    expect((await attemptLogin(email, NEW_PASSWORD)).status).toBe(204);
    expect((await attemptLogin(email, PASSWORD)).status).toBe(401);
    expect((await call(me, "GET", { cookie })).status).toBe(401);
  });

  it("responde igual a quem não tem conta, e não manda nada", async () => {
    const answer = await askFor("ninguem@exemplo.test");
    expect(answer).toMatchObject({ status: 204, body: null });
    await sendResetLink("ninguem@exemplo.test");
    expect(sent).toEqual([]);
  });

  it("o link vale uma vez, mesmo com dois cliques juntos", async () => {
    await sendResetLink(email);
    const token = lastToken();
    // Os dois já viram o pedido em aberto quando o primeiro grava.
    const { clicks } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const clicks = Promise.all([confirmWith(token), confirmWith(token, "terceira-senha")]);
      await untilBlocking(tx, 2);
      return { clicks };
    });
    expect((await clicks).map(({ status }) => status).sort()).toEqual([204, 410]);
    expect((await confirmWith(token)).body.error.code).toBe("invalid_reset");
  });

  it("o segundo clique que chega logo depois do primeiro ouve o mesmo", async () => {
    await sendResetLink(email);
    // Um clique já viu o pedido em aberto e está para gravar…
    const { click } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`;
      const click = confirmWith(lastToken());
      await untilBlocking(tx, 1, 'UPDATE "public"."users" SET "password_hash"%');
      // …quando o outro termina.
      await tx.passwordReset.updateMany({ where: { userId }, data: { usedAt: new Date() } });
      return { click };
    });
    expect(await click).toMatchObject({ status: 410, body: { error: { code: "invalid_reset" } } });
    expect((await attemptLogin(email, PASSWORD)).status).toBe(204);
  });

  it("dois pedidos juntos: chegam dois e-mails, e só um dos links vale", async () => {
    const { requests } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const requests = Promise.all([sendResetLink(email), sendResetLink(email)]);
      await untilBlocking(tx, 2);
      return { requests };
    });
    await requests;
    expect(sent).toHaveLength(2);
    const answers = [];
    for (const { content } of sent) answers.push(await confirmWith(tokenIn(content.url)));
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 410]);
  });

  it("quem entra com a senha antiga no instante da troca fica de fora", async () => {
    await sendResetLink(email);
    const { entering } = await adminDb.$transaction(async (tx) => {
      // A troca já gravou a senha e encerrou as sessões, mas ainda não terminou.
      await tx.user.update({ where: { id: userId }, data: { passwordHash: "a nova" } });
      await tx.passwordReset.updateMany({ where: { userId }, data: { usedAt: new Date() } });
      const entering = attemptLogin(email, PASSWORD);
      await Promise.race([entering, untilBlocking(tx)]);
      return { entering };
    });
    expect((await entering).status).toBe(401);
    expect(await adminDb.session.count({ where: { userId } })).toBe(0);
  });

  it("vence em uma hora, e pedir outro mata o anterior", async () => {
    await sendResetLink(email);
    const first = lastToken();
    const later = new Date(Date.now() + 61 * 60 * 1000);
    await expect(
      resetPassword({ token: first, password: NEW_PASSWORD }, uniqueIp(), later),
    ).rejects.toMatchObject({ code: "invalid_reset" });
    await sendResetLink(email);
    expect((await confirmWith(first)).status).toBe(410);
    expect((await confirmWith(lastToken())).status).toBe(204);
  });

  it("senha curta é erro no campo, e o link continua valendo", async () => {
    await sendResetLink(email);
    const token = lastToken();
    const { status, body } = await confirmWith(token, "curta");
    expect(status).toBe(422);
    expect(Object.keys(body.error.fields)).toEqual(["password"]);
    expect((await confirmWith(token)).status).toBe(204);
  });

  it("conta bloqueada não recebe link, e o que já tinha recebido para de valer", async () => {
    await sendResetLink(email);
    const token = lastToken();
    await adminDb.user.update({ where: { id: userId }, data: { disabledAt: new Date() } });
    expect((await confirmWith(token)).status).toBe(410);
    sent.length = 0;
    await sendResetLink(email);
    expect(sent).toEqual([]);
  });

  it("solta quem já estava barrado por errar a senha demais", async () => {
    const ip = uniqueIp();
    for (let attempt = 0; attempt < 6; attempt++) await attemptLogin(email, "errada", ip);
    expect((await attemptLogin(email, PASSWORD, ip)).status).toBe(429);
    await sendResetLink(email);
    const token = lastToken();
    await call(confirm, "POST", { ip, body: { token, password: NEW_PASSWORD } });
    expect((await attemptLogin(email, NEW_PASSWORD, ip)).status).toBe(204);
  });

  it("tem limite por conta, para não encher a caixa de ninguém", async () => {
    for (let sentSoFar = 0; sentSoFar < RESETS_PER_ACCOUNT.points; sentSoFar++) {
      expect((await askFor(email)).status).toBe(204);
    }
    expect((await askFor(email)).status).toBe(429);
  });

  it("e-mail fora do ar não muda a resposta", async () => {
    vi.mocked(fakeEmailProvider.send).mockRejectedValue(new Error("fora do ar"));
    expect((await askFor(email)).status).toBe(204);
  });

  it("sem e-mail configurado, avisa em vez de fingir", async () => {
    vi.stubEnv("EMAIL_PROVIDER", "");
    // O ambiente é lido uma vez por processo: recarrega os módulos.
    vi.resetModules();
    const { POST } = await import("@/app/api/auth/password-reset/route");
    const { status, body } = await call(POST, "POST", { body: { email } });
    expect(status).toBe(503);
    expect(body.error.code).toBe("email_unavailable");
  });
});
