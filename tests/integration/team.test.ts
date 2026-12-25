import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as accept } from "@/app/api/auth/invite/accept/route";
import { POST as preview } from "@/app/api/auth/invite/route";
import { GET as me } from "@/app/api/auth/me/route";
import { POST as switchTo } from "@/app/api/auth/switch/route";
import { PATCH as saveMember } from "@/app/api/team/[id]/route";
import { DELETE as revoke } from "@/app/api/team/invites/[id]/route";
import { POST as resend } from "@/app/api/team/invites/[id]/resend/route";
import { POST as invite } from "@/app/api/team/invites/route";
import { listBusinesses } from "@/server/modules/auth/businesses";
import { acceptInvite, INVITES_PER_BUSINESS, listInvites } from "@/server/modules/auth/invites";
import { listTeam } from "@/server/modules/auth/team";
import { receiveMessage } from "@/server/modules/conversations/receive";
import { replyToCustomer } from "@/server/modules/conversations/staff-actions";
import { fakeEmailProvider } from "@/server/modules/email/fake-provider";
import type { OutboundEmail } from "@/server/modules/email/provider";
import { AppError } from "@/server/platform/errors";
import { signIn } from "../support/api";
import { startChat } from "../support/conversation";
import {
  adminDb,
  createCustomer,
  createMember,
  createOpenBusiness,
  PASSWORD,
  uniquePhone,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { attemptLogin, call, sessionCookieFor, uniqueIp } from "../support/http";
import { untilBlocking } from "../support/locks";
import { bookFor, newRequest, NOW, staffActor } from "../support/scheduling";

let business: OpenBusinessFixture;
let owner: Awaited<ReturnType<typeof createMember>>;
let cookie: string;
const sent: OutboundEmail[] = [];

beforeEach(async () => {
  sent.length = 0;
  vi.spyOn(fakeEmailProvider, "send").mockImplementation((email) => {
    sent.push(email);
    return Promise.resolve();
  });
  business = await createOpenBusiness();
  owner = await createMember(business.tenantId);
  cookie = await sessionCookieFor(owner.user.email);
});
afterEach(() => vi.restoreAllMocks());

const newEmail = () => `convidada-${crypto.randomUUID().slice(0, 8)}@exemplo.test`;

const access = (extra: object = {}) => ({
  role: "staff",
  professionalId: null,
  canViewAllSchedules: false,
  ...extra,
});

const inviteTo = (email: string, extra: object = {}, options: object = {}) =>
  call(invite, "POST", { cookie, body: { email, ...access(extra) }, ...options });

/** O segredo do último e-mail. */
const lastToken = (): string => {
  const { content } = sent.at(-1) ?? {};
  return content ? (content.url.split("#")[1] ?? "") : "";
};

const acceptWith = (token: string, extra: object = {}) =>
  call(accept, "POST", { body: { token, ...extra } });
const PERSON = { name: "Bia Lima", password: "uma-senha-bem-longa" };

describe("convite", () => {
  it("quem não tinha conta escolhe nome e senha e já entra, com o papel combinado", async () => {
    const email = newEmail();
    const { status, body } = await inviteTo(` ${email.toUpperCase()} `, {
      professionalId: business.professional.id,
    });
    expect(status).toBe(201);
    expect(body.invite).toMatchObject({
      email,
      role: "staff",
      professional: { name: "Rita" },
      emailSent: true,
    });
    // O segredo vai só para o e-mail convidado, e depois do #, que não chega aos logs.
    const token = lastToken();
    expect(sent).toMatchObject([{ to: email, content: { businessName: "Negócio de teste" } }]);
    expect(sent[0]?.content.url).toBe(`http://localhost:3000/convite#${token}`);
    expect(JSON.stringify(body)).not.toContain(token);
    expect(JSON.stringify(await adminDb.memberInvite.findMany())).not.toContain(token);

    expect(await call(preview, "POST", { body: { token } })).toMatchObject({
      status: 200,
      body: { invite: { businessName: "Negócio de teste", email, hasAccount: false } },
    });
    const joined = await acceptWith(token, PERSON);
    expect(joined).toMatchObject({ status: 201, body: { signedIn: true } });
    const session = joined.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect((await call(me, "GET", { cookie: session })).body).toMatchObject({
      user: { name: "Bia Lima", email },
      role: "staff",
      professionalId: business.professional.id,
    });
    expect((await attemptLogin(email, PERSON.password)).status).toBe(204);
    expect(await listInvites(business.tenantId)).toEqual([]);
  });

  it("quem já tinha conta só ganha o vínculo: não troca senha nem entra sozinho", async () => {
    const other = await createOpenBusiness();
    const { user } = await createMember(other.tenantId);
    await inviteTo(user.email, { role: "admin" });
    const token = lastToken();
    expect((await call(preview, "POST", { body: { token } })).body.invite.hasAccount).toBe(true);

    const joined = await acceptWith(token, { name: "Outro nome", password: "senha-de-invasor" });
    expect(joined).toMatchObject({ status: 201, body: { signedIn: false } });
    expect(joined.headers.get("set-cookie")).toBeNull();
    expect((await attemptLogin(user.email, "senha-de-invasor")).status).toBe(401);
    expect((await attemptLogin(user.email, PASSWORD)).status).toBe(204);
    expect(await listBusinesses(user.id)).toHaveLength(2);
    expect(await adminDb.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      name: "Pessoa",
    });
  });

  it("conta nova sem nome ou com senha curta: erro no campo, e o link continua valendo", async () => {
    await inviteTo(newEmail());
    const token = lastToken();
    expect((await acceptWith(token)).body.error.fields).toEqual({
      name: ["Informe seu nome."],
      password: ["Escolha uma senha."],
    });
    expect(
      Object.keys((await acceptWith(token, { ...PERSON, password: "curta" })).body.error.fields),
    ).toEqual(["password"]);
    expect((await acceptWith(token, PERSON)).status).toBe(201);
  });

  it("vale uma vez, mesmo com dois cliques juntos", async () => {
    await inviteTo(newEmail());
    const token = lastToken();
    const answers = await Promise.all([acceptWith(token, PERSON), acceptWith(token, PERSON)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 410]);
    expect((await acceptWith(token, PERSON)).body.error.code).toBe("invalid_invite");
  });

  it("convidar de novo quem está aceitando neste instante: ela já é da equipe", async () => {
    const email = newEmail();
    const { id } = (await inviteTo(email)).body.invite;
    const { joining, inviting } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM member_invites WHERE id = ${id}::uuid FOR UPDATE`;
      const joining = acceptWith(lastToken(), PERSON);
      await untilBlocking(tx, 1);
      const inviting = inviteTo(email, { role: "admin" });
      await untilBlocking(tx, 2);
      return { joining, inviting };
    });
    expect((await joining).status).toBe(201);
    expect((await inviting).body.error.fields).toEqual({
      email: ["Esta pessoa já faz parte da equipe."],
    });
    expect(sent).toHaveLength(1);
    // O que foi aceito fica como estava.
    expect(await adminDb.memberInvite.findUniqueOrThrow({ where: { id } })).toMatchObject({
      role: "staff",
    });
  });

  it("aceitar em um navegador onde outra pessoa estava encerra a sessão dela", async () => {
    await inviteTo(newEmail());
    const joined = await call(accept, "POST", { cookie, body: { token: lastToken(), ...PERSON } });
    expect(joined.status).toBe(201);
    expect((await call(me, "GET", { cookie })).status).toBe(401);
  });

  it("tem limite por negócio, para ninguém usar o convite para encher caixas", async () => {
    const { id } = (await inviteTo(newEmail())).body.invite;
    for (let count = 1; count < INVITES_PER_BUSINESS.points; count++) {
      expect((await call(resend, "POST", { cookie, params: { id } })).status).toBe(200);
    }
    expect((await call(resend, "POST", { cookie, params: { id } })).status).toBe(429);
    expect((await inviteTo(newEmail())).status).toBe(429);
    expect(sent).toHaveLength(INVITES_PER_BUSINESS.points);
  });

  it("vencido, cancelado, de negócio suspenso ou inventado dá o mesmo erro", async () => {
    await inviteTo(newEmail());
    const token = lastToken();
    const inEightDays = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    await expect(acceptInvite({ token, ...PERSON }, uniqueIp(), inEightDays)).rejects.toMatchObject(
      { code: "invalid_invite" },
    );
    // Ainda valia quando a pessoa tocou no botão, e venceu enquanto a senha era calculada.
    const { expiresAt } = await adminDb.memberInvite.findFirstOrThrow({
      where: { tenantId: business.tenantId },
    });
    const invites = { where: { tenantId: business.tenantId } };
    await adminDb.memberInvite.updateMany({ ...invites, data: { expiresAt: new Date() } });
    const aMinuteAgo = new Date(Date.now() - 60_000);
    await expect(acceptInvite({ token, ...PERSON }, uniqueIp(), aMinuteAgo)).rejects.toMatchObject({
      code: "invalid_invite",
    });
    await adminDb.memberInvite.updateMany({ ...invites, data: { expiresAt } });
    await adminDb.tenant.update({
      where: { id: business.tenantId },
      data: { status: "suspended" },
    });
    expect((await acceptWith(token, PERSON)).status).toBe(410);
    await adminDb.tenant.update({ where: { id: business.tenantId }, data: { status: "active" } });

    const [open] = await listInvites(business.tenantId);
    const params = { id: open?.id ?? "" };
    expect((await call(revoke, "DELETE", { cookie, params })).status).toBe(204);
    expect((await acceptWith(token, PERSON)).status).toBe(410);
    expect((await acceptWith("inventado", PERSON)).status).toBe(410);
    expect((await call(revoke, "DELETE", { cookie, params })).status).toBe(404);
  });

  it("reenviar troca o link; convidar de novo atualiza o convite que já havia", async () => {
    const email = newEmail();
    const { id } = (await inviteTo(email)).body.invite;
    const first = lastToken();
    expect((await call(resend, "POST", { cookie, params: { id } })).status).toBe(200);
    const second = lastToken();
    expect((await acceptWith(first, PERSON)).status).toBe(410);

    expect((await inviteTo(email, { role: "admin" })).body.invite).toMatchObject({
      id,
      role: "admin",
    });
    expect((await acceptWith(second, PERSON)).status).toBe(410);
    expect((await acceptWith(lastToken(), PERSON)).status).toBe(201);
  });

  it("clique duplo manda um e-mail só, e o link dele funciona", async () => {
    const [email, key] = [newEmail(), "clique-duplo"];
    const answers = await Promise.all([inviteTo(email, {}, { key }), inviteTo(email, {}, { key })]);
    expect(answers.map(({ status }) => status)).toEqual([201, 201]);
    expect(sent).toHaveLength(1);
    expect((await acceptWith(lastToken(), PERSON)).status).toBe(201);
  });

  it("e-mail que não saiu aparece para reenviar, e o link perdido não vale", async () => {
    vi.mocked(fakeEmailProvider.send).mockImplementationOnce((email) => {
      sent.push(email);
      return Promise.reject(new Error("fora do ar"));
    });
    const { status, body } = await inviteTo(newEmail());
    expect(status).toBe(201);
    expect(body.invite.emailSent).toBe(false);
    expect((await acceptWith(lastToken(), PERSON)).status).toBe(410);
    const { id } = body.invite;
    const again = await call(resend, "POST", { cookie, params: { id } });
    expect(again.body.invite.emailSent).toBe(true);
    expect((await acceptWith(lastToken(), PERSON)).status).toBe(201);
  });

  it("não convida quem já está, nem dá um profissional que já tem dono", async () => {
    const { user, membership } = await createMember(business.tenantId, {
      role: "staff",
      professionalId: business.professional.id,
    });
    expect((await inviteTo(user.email)).body.error.fields).toEqual({
      email: ["Esta pessoa já faz parte da equipe."],
    });
    await adminDb.membership.update({
      where: { id: membership.id },
      data: { disabledAt: new Date() },
    });
    expect((await inviteTo(user.email)).body.error.fields.email[0]).toContain("Reative");
    const { body } = await inviteTo(newEmail(), { professionalId: business.professional.id });
    expect(Object.keys(body.error.fields)).toEqual(["professionalId"]);
    expect(sent).toEqual([]);
  });

  it("conta bloqueada pela plataforma não entra em equipe nenhuma", async () => {
    const { user } = await createMember((await createOpenBusiness()).tenantId);
    await inviteTo(user.email);
    await adminDb.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
    expect((await acceptWith(lastToken())).body.error.code).toBe("access_disabled");
    expect(await listTeam(business.tenantId)).toHaveLength(1);
  });

  it("se o profissional ganhou outro login no meio-tempo, a pessoa entra sem ele", async () => {
    await inviteTo(newEmail(), { professionalId: business.professional.id });
    await createMember(business.tenantId, {
      role: "staff",
      professionalId: business.professional.id,
    });
    const joined = await acceptWith(lastToken(), PERSON);
    const session = joined.headers.get("set-cookie")?.split(";")[0];
    expect((await call(me, "GET", { cookie: session })).body.professionalId).toBeNull();
  });

  it.each([
    ["reenviar", (options: object) => call(resend, "POST", options)],
    ["cancelar", (options: object) => call(revoke, "DELETE", options)],
  ])(
    "um dono faz do convite um de dono no instante em que o administrador vai %s: 403",
    async (_, act) => {
      const admin = await signIn(business.tenantId, { role: "admin" });
      const { id } = (await inviteTo(newEmail())).body.invite;
      const { acting } = await adminDb.$transaction(async (tx) => {
        await tx.memberInvite.update({ where: { id }, data: { role: "owner" } });
        const acting = act({ cookie: admin, params: { id } });
        await untilBlocking(tx, 1);
        return { acting };
      });
      expect((await acting).status).toBe(403);
      expect(await listInvites(business.tenantId)).toMatchObject([{ id, role: "owner" }]);
    },
  );

  it("administrador convida a equipe, mas não faz donos nem mexe em convite de dono", async () => {
    const admin = await signIn(business.tenantId, { role: "admin" });
    const asAdmin = { cookie: admin };
    expect((await inviteTo(newEmail(), { role: "admin" }, asAdmin)).status).toBe(201);
    expect((await inviteTo(newEmail(), { role: "owner" }, asAdmin)).status).toBe(403);

    const email = newEmail();
    const { id } = (await inviteTo(email, { role: "owner" })).body.invite;
    const params = { id };
    expect((await inviteTo(email, { role: "staff" }, asAdmin)).status).toBe(403);
    expect((await call(resend, "POST", { ...asAdmin, params })).status).toBe(403);
    expect((await call(revoke, "DELETE", { ...asAdmin, params })).status).toBe(403);
  });
});

describe("equipe", () => {
  const change = (id: string, body: object, session = cookie) =>
    call(saveMember, "PATCH", { cookie: session, params: { id }, body });

  it("muda papel e profissional, e vale na hora", async () => {
    const { user, membership } = await createMember(business.tenantId, { role: "staff" });
    const session = await sessionCookieFor(user.email);
    const professionalId = business.professional.id;
    expect((await change(membership.id, { role: "admin", professionalId })).body.member).toEqual({
      id: membership.id,
      name: "Pessoa",
      email: user.email,
      role: "admin",
      professional: { id: professionalId, name: "Rita" },
      canViewAllSchedules: false,
      active: true,
    });
    const { body } = await call(me, "GET", { cookie: session });
    expect(body).toMatchObject({ role: "admin", professionalId });
    expect(body.permissions).toContain("team.manage");
  });

  it("uma tela aberta há tempo não devolve o acesso que outra tirou", async () => {
    const { membership } = await createMember(business.tenantId, { role: "admin" });
    await change(membership.id, { active: false });
    const professionalId = business.professional.id;
    expect((await change(membership.id, { professionalId })).body.member).toMatchObject({
      role: "admin",
      professional: { id: professionalId },
      active: false,
    });
    await change(membership.id, { role: "staff" });
    expect((await change(membership.id, { canViewAllSchedules: true })).body.member).toMatchObject({
      role: "staff",
      professional: { id: professionalId },
      canViewAllSchedules: true,
      active: false,
    });
  });

  /** Alguém que atende, com uma conversa assumida. */
  async function attendant() {
    const { tenantId, channel, customer } = business;
    const { user, membership } = await createMember(tenantId, { role: "admin" });
    const { id: conversationId } = await adminDb.conversation.create({
      data: {
        tenantId,
        channelId: channel.id,
        customerId: customer.id,
        status: "human",
        assignedToId: membership.id,
      },
    });
    const conversation = () =>
      adminDb.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    return { user, membership, conversationId, conversation };
  }

  it("desativar encerra as sessões, e as conversas dela voltam a esperar por alguém", async () => {
    const { user, membership, conversation } = await attendant();
    const session = await sessionCookieFor(user.email);
    const { body } = await change(membership.id, { active: false });
    expect(body.member.active).toBe(false);
    expect((await call(me, "GET", { cookie: session })).status).toBe(401);
    expect(await conversation()).toMatchObject({ status: "waiting_human", assignedToId: null });

    await change(membership.id, { role: "staff", active: true });
    expect((await attemptLogin(user.email, PASSWORD)).status).toBe(204);
    expect(await listTeam(business.tenantId)).toMatchObject([{ role: "owner" }, { role: "staff" }]);
  });

  it("passar para um papel que não atende também solta as conversas; outra mudança, não", async () => {
    const { membership, conversation } = await attendant();
    await change(membership.id, { canViewAllSchedules: true });
    expect(await conversation()).toMatchObject({
      status: "human",
      assignedToId: membership.id,
    });
    await change(membership.id, { role: "staff" });
    expect(await conversation()).toMatchObject({ status: "waiting_human", assignedToId: null });
  });

  /** Outro dono, com os convites que ele mandou. */
  async function inviter() {
    const { user, membership } = await createMember(business.tenantId);
    const session = await sessionCookieFor(user.email);
    const inviteAs = async (role: string) => {
      const email = newEmail();
      expect((await inviteTo(email, { role }, { cookie: session })).status).toBe(201);
      return { email, token: lastToken() };
    };
    return { membership, session, inviteAs };
  }

  it("quem perde o acesso não deixa convite valendo; outra pessoa pode reenviá-lo", async () => {
    const { membership, inviteAs } = await inviter();
    const [back, helper] = [await inviteAs("owner"), await inviteAs("staff")];
    const mine = newEmail();
    await inviteTo(mine);
    const kept = lastToken();
    await change(membership.id, { active: false });

    expect((await acceptWith(back.token, PERSON)).body.error.code).toBe("invalid_invite");
    expect((await acceptWith(helper.token, PERSON)).body.error.code).toBe("invalid_invite");
    expect((await acceptWith(kept, PERSON)).status).toBe(201);

    const invites = await listInvites(business.tenantId);
    expect(invites.map(({ email }) => email)).toEqual([back.email, helper.email]);
    expect(invites.every(({ expiresAt }) => expiresAt <= new Date())).toBe(true);
    const { id = "" } = invites.find(({ email }) => email === helper.email) ?? {};
    expect((await call(resend, "POST", { cookie, params: { id } })).status).toBe(200);
    expect((await acceptWith(lastToken(), PERSON)).status).toBe(201);
  });

  it("dono que passa a administrador: só o convite de dono deixa de valer", async () => {
    const { membership, inviteAs } = await inviter();
    const [asOwner, asStaff] = [await inviteAs("owner"), await inviteAs("staff")];
    await change(membership.id, { role: "admin" });
    expect((await acceptWith(asOwner.token, PERSON)).status).toBe(410);
    expect((await acceptWith(asStaff.token, PERSON)).status).toBe(201);
  });

  it("convite mandado no instante em que a pessoa perde o acesso não escapa", async () => {
    const { membership, session } = await inviter();
    const { inviting } = await adminDb.$transaction(async (tx) => {
      await tx.membership.update({
        where: { id: membership.id },
        data: { disabledAt: new Date() },
      });
      const inviting = inviteTo(newEmail(), { role: "owner" }, { cookie: session });
      await Promise.race([inviting, untilBlocking(tx)]);
      return { inviting };
    });
    expect((await inviting).status).toBe(403);
    expect(sent).toEqual([]);
  });

  describe("desativar alguém no instante em que ele responde", () => {
    /** Os dois param na conversa, que outra pessoa segura, e seguem na ordem em que chegaram. */
    async function race(order: "responde antes" | "sai antes", changes: object) {
      const { tenantId, professional } = business;
      const { membership, conversationId, conversation } = await attendant();
      await adminDb.membership.update({
        where: { id: membership.id },
        data: { professionalId: professional.id },
      });
      const { id: lastReceivedId } = await adminDb.message.create({
        data: {
          ...{ tenantId, conversationId, body: "Oi", direction: "inbound" },
          ...{ status: "received", authorType: "customer" },
        },
      });
      const actor = staffActor(membership.id);
      const target = { tenantId, conversationId, lastReceivedId, actor };
      const reply = () =>
        replyToCustomer({ ...target, text: "Oi!" }, newRequest()).then(
          () => "respondida",
          (error: unknown) => (error instanceof AppError ? error.code : String(error)),
        );
      const leave = async () => (await change(membership.id, { active: false, ...changes })).status;

      const { both } = await adminDb.$transaction(async (tx) => {
        await tx.$executeRaw`
          SELECT 1 FROM conversations WHERE id = ${conversationId}::uuid FOR UPDATE`;
        const first = order === "responde antes" ? reply() : leave();
        await untilBlocking(tx, 1);
        const second = order === "responde antes" ? leave() : reply();
        await untilBlocking(tx, 2);
        return { both: Promise.all([first, second]) };
      });
      return { outcomes: await both, conversation: await conversation() };
    }
    const waiting = { status: "waiting_human", assignedToId: null };

    it.each([
      ["só o acesso", {}],
      // O profissional está em um índice único: mudá-lo trava o vínculo inteiro.
      ["também o profissional ligado", { professionalId: null }],
    ])(
      "mudando %s: a resposta sai, a conversa volta a esperar, e ninguém trava",
      async (_, extra) => {
        const { outcomes, conversation } = await race("responde antes", extra);
        expect(outcomes).toEqual(["respondida", 200]);
        expect(conversation).toMatchObject(waiting);
      },
    );

    it("se o acesso acabou antes, a resposta não sai nem prende a conversa a quem já saiu", async () => {
      const { outcomes, conversation } = await race("sai antes", {});
      expect(outcomes).toEqual([200, "forbidden"]);
      expect(conversation).toMatchObject(waiting);
    });
  });

  describe("desativar alguém no instante em que um cliente dele escreve", () => {
    const CHANGES = [
      ["só o acesso", {}],
      ["também o profissional ligado", { professionalId: null }],
    ] as const;
    const waiting = { status: "waiting_human", assignedToId: null };

    /** Quem atende, já ligado a um profissional. */
    async function attendantId(): Promise<string> {
      const options = { role: "admin" as const, professionalId: business.professional.id };
      return (await createMember(business.tenantId, options)).membership.id;
    }

    /** Dois cadastros com conversa aberta, e a mensagem que traz o telefone de um e o ID do outro. */
    async function twoRecords(
      assignedTo: { byPhone: string | null; byUserId: string | null },
      phone: string | null,
    ) {
      const { tenantId, channel } = business;
      const whatsappUserId = `BR.${crypto.randomUUID()}`;
      const [lower, higher] = [crypto.randomUUID(), crypto.randomUUID()].sort();
      const byPhone = await createCustomer(tenantId, { id: lower });
      const byUserId = await createCustomer(tenantId, { id: higher, phone, whatsappUserId });
      const talk = (customerId: string, assignedToId: string | null) =>
        adminDb.conversation.create({
          data: {
            ...{ tenantId, channelId: channel.id, customerId, assignedToId },
            status: assignedToId ? "human" : "automated",
          },
        });
      // Na ordem contrária à dos cadastros.
      await talk(byUserId.id, assignedTo.byUserId);
      await talk(byPhone.id, assignedTo.byPhone);
      const from = { phone: byPhone.phone, whatsappUserId };
      const message = { externalId: "wamid.junta", from, profileName: null, quotedId: null };
      const write = () => receiveMessage(channel, { ...message, text: "Oi", sentAt: NOW }, NOW);
      return { byPhone, byUserId, write };
    }

    const open = () =>
      adminDb.conversation.findMany({
        where: { tenantId: business.tenantId, status: { not: "closed" } },
        orderBy: { customerId: "asc" },
      });

    it.each(CHANGES)("PARAR, mudando %s: valem os dois", async (_, changes) => {
      const { tenantId, channel, customer } = business;
      const id = await attendantId();
      await adminDb.conversation.create({
        data: {
          ...{ tenantId, channelId: channel.id, customerId: customer.id },
          ...{ status: "human", assignedToId: id },
        },
      });
      const chat = startChat(business, { phone: customer.phone });
      await chat.write("PARAR");
      const { both } = await adminDb.$transaction(async (tx) => {
        // O robô para aqui, já com a conversa na mão e antes de gravar a resposta.
        await tx.$executeRaw`
          SELECT 1 FROM messages WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
        const answering = chat.receive();
        await untilBlocking(tx);
        const leaving = change(id, { active: false, ...changes });
        await untilBlocking(tx, 2);
        return { both: Promise.all([leaving, answering]) };
      });
      const [{ status }, replies] = await both;
      expect(status).toBe(200);
      expect(replies).toEqual([expect.stringContaining("você não vai mais receber")]);
      expect(await open()).toMatchObject([waiting]);
    });

    it.each(CHANGES)(
      "e dois cadastros viram um, mudando %s: a conversa volta a esperar",
      async (_, changes) => {
        const id = await attendantId();
        const { byPhone, byUserId, write } = await twoRecords(
          { byPhone: null, byUserId: id },
          null,
        );
        const { id: booked } = await bookFor(business, { customer: { id: byUserId.id } });
        const { both } = await adminDb.$transaction(async (tx) => {
          // Quem junta para aqui, já com os dois cadastros na mão.
          await tx.$executeRaw`SELECT 1 FROM appointments WHERE id = ${booked}::uuid FOR UPDATE`;
          const joining = write();
          await untilBlocking(tx);
          const leaving = change(id, { active: false, ...changes });
          await untilBlocking(tx, 2);
          return { both: Promise.all([leaving, joining]) };
        });
        expect((await both)[0].status).toBe(200);
        expect(await open()).toMatchObject([{ ...waiting, customerId: byPhone.id }]);
      },
    );

    it.each([
      ["que viram um", null, 1],
      ["e o ID de um passou ao outro", uniquePhone(), 2],
    ])("e ele atendia os dois cadastros, %s: ninguém trava", async (_, phone, left) => {
      const id = await attendantId();
      const { byPhone, byUserId, write } = await twoRecords({ byPhone: id, byUserId: id }, phone);
      const { both } = await adminDb.$transaction(async (tx) => {
        // Quem sai para na primeira conversa, e quem escreve, em um dos cadastros.
        await tx.$executeRaw`
          SELECT 1 FROM conversations WHERE tenant_id = ${business.tenantId}::uuid FOR UPDATE`;
        const leaving = change(id, { active: false });
        await untilBlocking(tx);
        const writing = write();
        await untilBlocking(tx, 2);
        return { both: Promise.all([leaving, writing]) };
      });
      expect((await both)[0].status).toBe(200);
      const owners = [byPhone.id, byUserId.id].slice(0, left);
      expect(await open()).toMatchObject(owners.map((customerId) => ({ ...waiting, customerId })));
    });
  });

  it("ninguém muda o próprio papel nem se desativa, mas pode se ligar a um profissional", async () => {
    const { id } = owner.membership;
    for (const body of [{ role: "admin" }, { active: false }]) {
      expect((await change(id, body)).body.error.code).toBe("own_access");
    }
    const professionalId = business.professional.id;
    expect((await change(id, { professionalId })).status).toBe(200);
  });

  /** Os dois pedidos já foram aceitos na porta quando o primeiro deles grava. */
  async function demoteEachOther() {
    const other = await createMember(business.tenantId);
    const session = await sessionCookieFor(other.user.email);
    const { race } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT 1 FROM memberships WHERE tenant_id = ${business.tenantId}::uuid FOR UPDATE`;
      const race = Promise.all([
        change(other.membership.id, { role: "staff" }),
        change(owner.membership.id, { role: "staff" }, session),
      ]);
      await untilBlocking(tx, 2);
      return { race };
    });
    return race;
  }

  it("dois donos que se rebaixam ao mesmo tempo: sempre sobra um", async () => {
    const answers = await demoteEachOther();
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(answers.map(({ body }) => body.error?.code)).toContain("last_owner");
    const owners = { tenantId: business.tenantId, role: "owner" as const, disabledAt: null };
    expect(await adminDb.membership.count({ where: owners })).toBe(1);
  });

  it("dono com a conta bloqueada pela plataforma não conta como o que sobrou", async () => {
    const { user } = await createMember(business.tenantId);
    await adminDb.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
    const answers = await demoteEachOther();
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it("administrador não mexe em dono nem promove ninguém a dono", async () => {
    const admin = await signIn(business.tenantId, { role: "admin" });
    const { membership } = await createMember(business.tenantId, { role: "staff" });
    expect((await change(owner.membership.id, { role: "staff" }, admin)).status).toBe(403);
    expect((await change(membership.id, { role: "owner" }, admin)).status).toBe(403);
    expect((await change(membership.id, { role: "admin" }, admin)).status).toBe(200);
  });

  it("um profissional tem um login só, também na corrida", async () => {
    const professionalId = business.professional.id;
    const people = await Promise.all(
      [1, 2].map(() => createMember(business.tenantId, { role: "staff" })),
    );
    const answers = await Promise.all(
      people.map(({ membership }) => change(membership.id, { professionalId })),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 422]);
    const refused = answers.find(({ status }) => status === 422);
    expect(refused?.body.error.fields).toEqual({
      professionalId: ["Este profissional já tem um acesso ao painel."],
    });
  });
});

describe("mais de um negócio", () => {
  it("troca de negócio sem sair, e o cookie antigo morre", async () => {
    const other = await createOpenBusiness();
    await createMember(other.tenantId, { userId: owner.user.id, role: "staff" });
    const { status, headers } = await call(switchTo, "POST", {
      cookie,
      body: { tenantId: other.tenantId },
    });
    expect(status).toBe(204);
    const session = headers.get("set-cookie")?.split(";")[0];
    expect((await call(me, "GET", { cookie: session })).body).toMatchObject({
      tenant: { slug: other.tenant.slug },
      role: "staff",
    });
    expect((await call(me, "GET", { cookie })).status).toBe(401);
    expect(await adminDb.session.count({ where: { userId: owner.user.id } })).toBe(1);
  });

  it("a aba que ficou no negócio anterior não lê nem grava neste", async () => {
    const other = await createOpenBusiness();
    const { membership } = await createMember(other.tenantId, { userId: owner.user.id });
    const switched = await call(switchTo, "POST", { cookie, body: { tenantId: other.tenantId } });
    const session = switched.headers.get("set-cookie")?.split(";")[0];
    const from = (memberId: string) => ({ cookie: session, headers: { "x-member-id": memberId } });

    const stale = from(owner.membership.id);
    const refused = [await call(me, "GET", stale), await inviteTo(newEmail(), {}, stale)];
    expect(refused.map(({ status, body }) => [status, body.error.code])).toEqual(
      refused.map(() => [412, "session_changed"]),
    );
    expect(await listInvites(other.tenantId)).toEqual([]);
    expect((await call(me, "GET", from(membership.id))).status).toBe(200);
  });

  it("só entra onde tem vínculo ativo, e a lista mostra só esses", async () => {
    const [stranger, left, closed] = [
      await createOpenBusiness(),
      await createOpenBusiness(),
      await createOpenBusiness(),
    ];
    const { membership } = await createMember(left.tenantId, { userId: owner.user.id });
    await adminDb.membership.update({
      where: { id: membership.id },
      data: { disabledAt: new Date() },
    });
    await createMember(closed.tenantId, { userId: owner.user.id });
    await adminDb.tenant.update({
      where: { id: closed.tenantId },
      data: { status: "suspended" },
    });
    for (const { tenantId } of [stranger, left, closed]) {
      const { status } = await call(switchTo, "POST", { cookie, body: { tenantId } });
      expect(status).toBe(404);
    }
    expect((await call(me, "GET", { cookie })).status).toBe(200);
    expect(await listBusinesses(owner.user.id)).toMatchObject([{ tenantId: business.tenantId }]);
  });
});
