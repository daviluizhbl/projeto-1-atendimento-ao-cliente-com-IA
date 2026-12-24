import { describe, expect, it } from "vitest";
import { z } from "zod";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as me } from "@/app/api/auth/me/route";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { findPrincipal } from "@/server/modules/auth/sessions";
import { withTenant } from "@/server/platform/db";
import { addMinutes, adminDb, createBusiness, createMember, PASSWORD } from "../support/fixtures";
import { attemptLogin, request, sessionCookieFor } from "../support/http";

const DAY = 24 * 60;

async function signIn(options?: Parameters<typeof createMember>[1]) {
  const business = await createBusiness();
  const member = await createMember(business.tenantId, options);
  const cookie = await sessionCookieFor(member.user.email);
  return { business, ...member, cookie, token: cookie.split("=")[1] ?? "" };
}

const statusOfMe = async (cookie?: string) => (await me(request("GET", { cookie }))).status;

describe("entrar", () => {
  it("abre a sessão com um cookie que JavaScript não lê", async () => {
    const { tenantId } = await createBusiness();
    const { user } = await createMember(tenantId);
    const response = await attemptLogin(user.email, PASSWORD);

    expect(response.status).toBe(204);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^agendaia_session=[\w-]{43}; /);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
  });

  it("aceita o e-mail com maiúsculas e espaços em volta", async () => {
    const { tenantId } = await createBusiness();
    const { user } = await createMember(tenantId);
    expect((await attemptLogin(` ${user.email.toUpperCase()} `, PASSWORD)).status).toBe(204);
  });

  it("responde igual para senha errada e para e-mail que não existe", async () => {
    const { tenantId } = await createBusiness();
    const { user } = await createMember(tenantId);
    const wrongPassword = await attemptLogin(user.email, "errada");
    const unknownEmail = await attemptLogin("ninguem@exemplo.test", "errada");

    expect([wrongPassword.status, unknownEmail.status]).toEqual([401, 401]);
    const [first, second] = await Promise.all([wrongPassword.json(), unknownEmail.json()]);
    const withoutId = ({ error }: { error: object }) => ({ ...error, correlationId: null });
    expect(withoutId(first)).toEqual(withoutId(second));
  });

  it("guarda só o hash do token", async () => {
    const { user, token } = await signIn();
    const session = await adminDb.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(session.tokenHash).not.toContain(token);
    expect(session.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("recusa pessoa, vínculo ou negócio desativado, e só depois da senha certa", async () => {
    const disabledAt = new Date();
    const suspended = await createBusiness({ status: "suspended" });
    const inSuspended = await createMember(suspended.tenantId);

    const business = await createBusiness();
    const formerMember = await createMember(business.tenantId);
    await adminDb.membership.update({
      where: { id: formerMember.membership.id },
      data: { disabledAt },
    });
    const disabledUser = await createMember(business.tenantId);
    await adminDb.user.update({ where: { id: disabledUser.user.id }, data: { disabledAt } });

    for (const { user } of [inSuspended, formerMember, disabledUser]) {
      const response = await attemptLogin(user.email, PASSWORD);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: "access_disabled" } });
      expect((await attemptLogin(user.email, "errada")).status).toBe(401);
    }
  });

  it("quem atua em mais de um negócio entra no vínculo ativo mais antigo", async () => {
    const [left, older, newer] = [
      await createBusiness(),
      await createBusiness(),
      await createBusiness(),
    ];
    const { user } = await createMember(newer.tenantId, { createdAt: new Date("2026-06-01") });
    await createMember(older.tenantId, { userId: user.id, createdAt: new Date("2026-03-01") });
    const { membership: oldest } = await createMember(left.tenantId, {
      userId: user.id,
      createdAt: new Date("2026-01-01"),
    });
    await adminDb.membership.update({
      where: { id: oldest.id },
      data: { disabledAt: new Date() },
    });

    const cookie = await sessionCookieFor(user.email);
    const body: unknown = await (await me(request("GET", { cookie }))).json();
    expect(body).toMatchObject({ tenant: { slug: older.tenant.slug } });
  });

  it("entrar por cima de uma sessão aberta encerra a anterior", async () => {
    const { user, cookie } = await signIn();
    const response = await login(
      request("POST", { cookie, body: { email: user.email, password: PASSWORD } }),
    );
    expect(response.status).toBe(204);
    expect(await statusOfMe(cookie)).toBe(401);
  });
});

describe("sessão", () => {
  it("identifica a pessoa, o negócio e as permissões", async () => {
    const { user, business, cookie } = await signIn({ role: "staff" });
    const response = await me(request("GET", { cookie }));
    expect(await response.json()).toEqual({
      user: { id: user.id, name: user.name, email: user.email },
      tenant: {
        name: business.tenant.name,
        slug: business.tenant.slug,
        timezone: "America/Sao_Paulo",
      },
      role: "staff",
      professionalId: null,
      permissions: ["schedule.read.own", "schedule.write.own"],
    });
  });

  it("sem cookie, ou com um inventado, responde 401", async () => {
    expect(await statusOfMe()).toBe(401);
    expect(await statusOfMe("agendaia_session=inventado")).toBe(401);
  });

  it("sair encerra a sessão no servidor, não só no navegador", async () => {
    const { cookie } = await signIn();
    const response = await logout(request("POST", { cookie }));
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await statusOfMe(cookie)).toBe(401);
  });

  it("sair de um aparelho não derruba o outro", async () => {
    const { user, cookie: phone } = await signIn();
    const computer = await sessionCookieFor(user.email);
    await logout(request("POST", { cookie: phone }));
    expect(await statusOfMe(computer)).toBe(200);
  });

  it("desativar a pessoa, o vínculo ou o negócio derruba o acesso na hora", async () => {
    const disabledAt = new Date();
    const [person, member, business] = [await signIn(), await signIn(), await signIn()];

    await adminDb.user.update({ where: { id: person.user.id }, data: { disabledAt } });
    await adminDb.membership.update({
      where: { id: member.membership.id },
      data: { disabledAt },
    });
    await adminDb.tenant.update({
      where: { id: business.business.tenantId },
      data: { status: "suspended" },
    });

    for (const { cookie } of [person, member, business]) {
      expect(await statusOfMe(cookie)).toBe(401);
    }
  });

  it("reativar a pessoa ou o vínculo não devolve a sessão que estava aberta", async () => {
    // O caso real: o celular foi perdido, o dono desativa e depois reativa.
    const [person, member] = [await signIn(), await signIn()];
    for (const disabledAt of [new Date(), null]) {
      await adminDb.user.update({ where: { id: person.user.id }, data: { disabledAt } });
      // Pelo mesmo caminho que o painel usa, que não enxerga a tabela de sessões.
      await withTenant(member.business.tenantId, (db) =>
        db.membership.update({ where: { id: member.membership.id }, data: { disabledAt } }),
      );
    }
    for (const { cookie, user } of [person, member]) {
      expect(await statusOfMe(cookie)).toBe(401);
      expect(await statusOfMe(await sessionCookieFor(user.email))).toBe(200);
    }
  });

  it("trocar a senha encerra as sessões abertas; trocar o nome, não", async () => {
    const { user, cookie } = await signIn();
    const update = (data: { name?: string; passwordHash?: string }) =>
      adminDb.user.update({ where: { id: user.id }, data });

    await update({ name: "Outro nome" });
    expect(await statusOfMe(cookie)).toBe(200);
    await update({ passwordHash: "outra" });
    expect(await statusOfMe(cookie)).toBe(401);
  });

  it("mudar o papel vale para quem já está dentro", async () => {
    const { membership, token } = await signIn({ role: "admin" });
    await adminDb.membership.update({ where: { id: membership.id }, data: { role: "staff" } });
    const principal = await findPrincipal(token);
    expect(principal?.permissions.has("team.manage")).toBe(false);
  });

  it("vence depois de 7 dias sem uso", async () => {
    const { token } = await signIn();
    const now = new Date();
    expect(await findPrincipal(token, addMinutes(now, 7 * DAY + 1))).toBeNull();
    expect(await findPrincipal(token, addMinutes(now, 7 * DAY - 1))).not.toBeNull();
  });

  it("com uso contínuo se renova, mas nunca passa de 30 dias", async () => {
    const { token } = await signIn();
    const start = new Date();
    for (let day = 5; day < 30; day += 5) {
      expect(await findPrincipal(token, addMinutes(start, day * DAY))).not.toBeNull();
    }
    expect(await findPrincipal(token, addMinutes(start, 30 * DAY - 1))).not.toBeNull();
    expect(await findPrincipal(token, addMinutes(start, 30 * DAY + 1))).toBeNull();
  });

  it("não grava no banco a cada acesso, só uma vez por dia", async () => {
    const { user, token } = await signIn();
    const expiry = async () =>
      (await adminDb.session.findFirstOrThrow({ where: { userId: user.id } })).expiresAt;

    const initial = await expiry();
    await findPrincipal(token, addMinutes(new Date(), DAY / 2));
    expect(await expiry()).toEqual(initial);
    await findPrincipal(token, addMinutes(new Date(), DAY + 1));
    expect((await expiry()).getTime()).toBeGreaterThan(initial.getTime());
  });

  it("entrar de novo limpa as sessões vencidas da pessoa", async () => {
    const { user, token } = await signIn();
    await adminDb.session.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(0) },
    });
    await sessionCookieFor(user.email);
    expect(await adminDb.session.count({ where: { userId: user.id } })).toBe(1);
    expect(await findPrincipal(token)).toBeNull();
  });
});

describe("rota protegida", () => {
  const manageTeam = protectedRoute(
    { permission: "team.manage", body: z.strictObject({ nome: z.string() }) },
    async ({ principal, body }) => Response.json({ tenantId: principal.tenantId, ...body }),
  );
  const call = async (cookie: string | undefined, body: unknown) =>
    (await manageTeam(request("POST", { cookie, body }))).status;

  it("confere a sessão, depois a permissão e só então os dados", async () => {
    const [admin, staff] = [await signIn({ role: "admin" }), await signIn({ role: "staff" })];
    expect(await call(undefined, { errado: 1 })).toBe(401);
    expect(await call(staff.cookie, { errado: 1 })).toBe(403);
    expect(await call(admin.cookie, { errado: 1 })).toBe(422);
    expect(await call(admin.cookie, { nome: "Ana" })).toBe(200);
  });

  it("recusa o cookie da vítima usado a partir de outro site", async () => {
    const { cookie } = await signIn();
    const response = await manageTeam(
      request("POST", {
        cookie,
        body: { nome: "Ana" },
        headers: { origin: "https://site-malicioso.example" },
      }),
    );
    expect(response.status).toBe(403);
  });
});
