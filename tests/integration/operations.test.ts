import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GET as me } from "@/app/api/auth/me/route";
import { acceptInvite, previewInvite } from "@/server/modules/auth/invites";
import { resetPassword } from "@/server/modules/auth/password-reset";
import { DeliveryError } from "@/server/modules/messaging/provider";
import { createBusiness } from "../../scripts/create-business";
import { listDeadEvents, retryDeadEvents } from "../../scripts/dead-events";
import { createPasswordLink } from "../../scripts/password-link";
import { registerChannel } from "../../scripts/register-channel";
import { startChat } from "../support/conversation";
import {
  adminDb,
  createMember,
  createOpenBusiness,
  PASSWORD,
  uniquePhone,
} from "../support/fixtures";
import { attemptLogin, call, sessionCookieFor } from "../support/http";
import { untilBlocking } from "../support/locks";
import { deliver } from "../support/webhook";
import { inboundWebhook } from "../support/whatsapp";

// Os comandos de quem cuida da plataforma.

describe("criar um negócio", () => {
  const newBusiness = () => {
    const slug = `novo-${randomInt(1e9, 1e12)}`;
    return { slug, name: "Clínica Aurora", ownerEmail: `dona@${slug}.test` };
  };
  const ip = () => `198.51.100.${randomInt(1, 255)}`;
  const answers = { name: "Lia", password: "uma-senha-bem-comprida" };
  const findBySlug = (slug: string) =>
    adminDb.tenant.findUniqueOrThrow({
      where: { slug },
      include: { settings: true, aiSettings: true, memberships: { include: { user: true } } },
    });

  it("a dona entra pelo link, com o negócio pronto para configurar", async () => {
    const business = newBusiness();
    const token = await createBusiness(adminDb, {
      ...business,
      ownerEmail: ` ${business.ownerEmail.toUpperCase()} `,
    });
    expect(await previewInvite(token, ip())).toEqual({
      businessName: "Clínica Aurora",
      email: business.ownerEmail,
      hasAccount: false,
    });
    expect(await acceptInvite({ token, ...answers }, ip())).toEqual(expect.any(String));
    expect(await findBySlug(business.slug)).toMatchObject({
      status: "active",
      settings: { dailyMessageLimit: 500 },
      aiSettings: { enabled: true },
      memberships: [{ role: "owner", user: { email: business.ownerEmail } }],
    });
  });

  it("enquanto ninguém entrou, repetir conserta o e-mail, e só o link novo vale", async () => {
    const business = newBusiness();
    const wrong = await createBusiness(adminDb, { ...business, ownerEmail: "errada@exemplo.test" });
    const right = await createBusiness(adminDb, { ...business, name: "Clínica Aurora Centro" });
    await expect(previewInvite(wrong, ip())).rejects.toMatchObject({ code: "invalid_invite" });
    expect(await previewInvite(right, ip())).toMatchObject({
      businessName: "Clínica Aurora Centro",
      email: business.ownerEmail,
    });
  });

  it("negócio que já tem equipe é recusado, até por um endereço antigo, e nada muda", async () => {
    const { tenantId, tenant } = await createOpenBusiness();
    await createMember(tenantId, { role: "owner" });
    const { slug: newer } = newBusiness();
    await adminDb.tenant.update({ where: { id: tenantId }, data: { slug: newer } });
    for (const slug of [tenant.slug, newer]) {
      const attempt = createBusiness(adminDb, { ...newBusiness(), slug });
      await expect(attempt).rejects.toThrow("já tem equipe");
    }
    expect(await findBySlug(newer)).toMatchObject({ id: tenantId, name: tenant.name });
    expect(await adminDb.memberInvite.count({ where: { tenantId } })).toBe(0);
  });

  it("com a dona aceitando neste instante, espera ela entrar e recusa", async () => {
    const business = newBusiness();
    await createBusiness(adminDb, business);
    const { id: tenantId } = await findBySlug(business.slug);
    const { user } = await createMember((await createOpenBusiness()).tenantId);
    let repeated: Promise<unknown> = Promise.resolve();
    // O que aceitar faz no banco: segura o convite, cria o vínculo e só então o encerra.
    await adminDb.$transaction(async (db) => {
      await db.$executeRaw`
        SELECT 1 FROM member_invites WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      repeated = createBusiness(adminDb, business);
      repeated.catch(() => undefined);
      await untilBlocking(db);
      await db.membership.create({ data: { tenantId, userId: user.id, role: "owner" } });
      await db.memberInvite.updateMany({ where: { tenantId }, data: { acceptedAt: new Date() } });
    });
    await expect(repeated).rejects.toThrow("já tem equipe");
    expect(await adminDb.memberInvite.count({ where: { tenantId } })).toBe(1);
  });

  it.each([
    ["endereço com espaço", { slug: "clinica aurora" }, /letras sem acento/],
    ["sem nome", { name: " " }, /name/],
    ["e-mail pela metade", { ownerEmail: "dona@" }, /e-mail válido/],
  ])("%s: explica o que falta, e nada é criado", async (_, wrong, message) => {
    const business = { ...newBusiness(), ...wrong };
    await expect(createBusiness(adminDb, business)).rejects.toThrow(message);
    expect(await adminDb.tenant.count({ where: { slug: business.slug } })).toBe(0);
  });
});

describe("link de senha nova", () => {
  const password = "outra-senha-bem-longa";
  const ip = () => `198.51.100.${randomInt(1, 255)}`;

  it("devolve a conta ao dono: a senha antiga não vale mais, e quem estava dentro sai", async () => {
    const { tenantId } = await createOpenBusiness();
    const { user } = await createMember(tenantId, { role: "owner" });
    const cookie = await sessionCookieFor(user.email);
    const replaced = await createPasswordLink(adminDb, user.email);
    const token = await createPasswordLink(adminDb, ` ${user.email.toUpperCase()} `);

    await expect(resetPassword({ token: replaced, password }, ip())).rejects.toMatchObject({
      code: "invalid_reset",
    });
    // Até alguém usar o link, nada muda.
    expect((await call(me, "GET", { cookie })).status).toBe(200);
    await resetPassword({ token, password }, ip());
    expect((await call(me, "GET", { cookie })).status).toBe(401);
    expect((await attemptLogin(user.email, PASSWORD)).status).toBe(401);
    expect((await attemptLogin(user.email, password)).status).toBe(204);
  });

  it("diz quando não há conta com aquele e-mail", async () => {
    await expect(createPasswordLink(adminDb, "ninguem@exemplo.test")).rejects.toThrow(
      "Não há conta",
    );
    await expect(createPasswordLink(adminDb, "sem-arroba")).rejects.toThrow("e-mail");
  });
});

describe("cadastrar um número de WhatsApp", () => {
  const newNumber = () => ({
    externalId: String(randomInt(1e9, 1e12)),
    displayPhone: "(11) 3000-0000",
  });
  const channelsOf = (tenantId: string) =>
    adminDb.messagingChannel.findMany({ where: { tenantId }, orderBy: { id: "asc" } });

  it("passa a valer no lugar do anterior, e o webhook reconhece o negócio", async () => {
    const { tenantId, tenant } = await createOpenBusiness();
    const { externalId, displayPhone } = newNumber();
    await registerChannel(adminDb, { slug: tenant.slug, externalId, displayPhone });
    expect(await channelsOf(tenantId)).toMatchObject([
      { provider: "fake", active: false },
      { provider: "whatsapp_cloud", externalId, displayPhone: "+551130000000", active: true },
    ]);

    const phone = uniquePhone().slice(1);
    await deliver(inboundWebhook(externalId, { phone, text: "oi" }));
    expect(await adminDb.message.count({ where: { tenantId, body: "oi" } })).toBe(1);
  });

  it("repetir não cria outro, e religa o que estava desligado", async () => {
    const { tenantId, tenant } = await createOpenBusiness();
    const [first, second] = [newNumber(), newNumber()];
    for (const number of [first, second, first]) {
      await registerChannel(adminDb, { slug: tenant.slug, ...number });
    }
    expect(await channelsOf(tenantId)).toMatchObject([
      { provider: "fake", active: false },
      { externalId: first.externalId, active: true },
      { externalId: second.externalId, active: false },
    ]);
  });

  it("o número de outro negócio é recusado, e nada muda para nenhum dos dois", async () => {
    const [mine, theirs] = [await createOpenBusiness(), await createOpenBusiness()];
    const number = newNumber();
    await registerChannel(adminDb, { slug: theirs.tenant.slug, ...number });
    const before = [await channelsOf(mine.tenantId), await channelsOf(theirs.tenantId)];

    const attempt = registerChannel(adminDb, {
      slug: mine.tenant.slug,
      ...number,
      displayPhone: "(21) 3000-0000",
    });
    await expect(attempt).rejects.toThrow("Este número já é de outro negócio.");
    expect([await channelsOf(mine.tenantId), await channelsOf(theirs.tenantId)]).toEqual(before);
  });

  it.each([
    ["negócio que não existe", { slug: "nao-existe" }, /Não há negócio/],
    ["ID com letra", { externalId: "12345abc" }, /só tem algarismos/],
    ["telefone sem DDD", { displayPhone: "3000-0000" }, /telefone com DDD/],
  ])("%s: explica o que falta", async (_, wrong, message) => {
    const { tenant } = await createOpenBusiness();
    const attempt = registerChannel(adminDb, { slug: tenant.slug, ...newNumber(), ...wrong });
    await expect(attempt).rejects.toThrow(message);
  });
});

describe("o que a fila desistiu de processar", () => {
  it("aparece na lista sem dizer quem é o cliente, e reenviado sai uma vez", async () => {
    const business = await createOpenBusiness();
    const phone = uniquePhone();
    const chat = startChat(business, { phone });
    await chat.write("agendar");
    const refused = new DeliveryError("meta_131000", "refused");
    const resolveProvider = () => ({ name: "fake" as const, send: () => Promise.reject(refused) });
    await chat.receive({ resolveProvider });

    const dead = (await listDeadEvents(adminDb)).filter(
      ({ tenant }) => tenant.slug === business.tenant.slug,
    );
    expect(dead).toMatchObject([{ type: "message.queued", lastError: "meta_131000" }]);
    expect(JSON.stringify(dead)).not.toContain(phone.slice(-8));

    const ids = dead.map(({ id }) => id);
    expect(await retryDeadEvents(adminDb, ids)).toBe(1);
    const [again, ...others] = await chat.receive();
    expect(again).toContain("Para que dia?");
    expect(others).toEqual([]);
    expect((await chat.stored()).messages.at(-1)).toMatchObject({ status: "sent" });

    // Já saiu: pedir de novo não repete a mensagem.
    expect(await retryDeadEvents(adminDb, ids)).toBe(0);
    expect(await chat.receive()).toEqual([]);
  });

  it("não traz de volta o que o negócio já deixou para lá", async () => {
    const { tenantId } = await createOpenBusiness();
    const { id } = await adminDb.outboxEvent.create({
      data: {
        ...{ tenantId, type: "agenda.released", payload: {}, dedupeKey: "parado" },
        ...{ status: "dead", dismissedAt: new Date() },
      },
    });
    expect((await listDeadEvents(adminDb)).map((event) => event.id)).not.toContain(id);
    expect(await retryDeadEvents(adminDb, [id])).toBe(0);
  });
});
