import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/webhooks/whatsapp/route";
import { INVALID_SIGNATURES } from "@/server/modules/messaging/whatsapp/admit-meta";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createOpenBusiness,
  uniquePhone,
} from "../support/fixtures";
import { uniqueIp } from "../support/http";
import { at, bookFor, storedEvents } from "../support/scheduling";
import { deliver } from "../support/webhook";
import { inboundWebhook } from "../support/whatsapp";

/** Do jeito que a Meta manda: só números. */
const digits = (phone: string): string => phone.slice(1);

/** A Meta só informa os segundos: no mesmo segundo, vale a ordem de chegada. */
const storedMessages = (tenantId: string) =>
  adminDb.message.findMany({
    where: { tenantId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

const storedConversations = (tenantId: string) =>
  adminDb.conversation.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });

/** Os cadastros que ainda são de alguém. */
const storedCustomers = (tenantId: string) =>
  adminDb.customer.findMany({
    where: { tenantId, anonymizedAt: null },
    orderBy: { createdAt: "asc" },
  });

describe("mensagem de cliente", () => {
  it("fica guardada, cadastra quem escreveu e pede a resposta", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const phone = uniquePhone();
    const id = `wamid.${randomUUID()}`;
    const writtenAt = new Date(Math.floor(Date.now() / 1000) * 1000 - 5_000);
    const { status } = await deliver(
      inboundWebhook(channel.externalId, {
        phone: digits(phone),
        name: "Ana Beatriz",
        id,
        text: "Quero marcar um corte",
        at: writtenAt,
      }),
    );

    expect(status).toBe(200);
    const [conversation] = await storedConversations(tenantId);
    const customer = await adminDb.customer.findFirst({ where: { tenantId, phone } });
    expect(customer).toMatchObject({ name: "Ana Beatriz", phone });
    expect(conversation).toMatchObject({
      customerId: customer?.id,
      channelId: channel.id,
      status: "automated",
    });
    const messages = await storedMessages(tenantId);
    expect(messages).toMatchObject([
      {
        conversationId: conversation?.id,
        direction: "inbound",
        status: "received",
        authorType: "customer",
        body: "Quero marcar um corte",
        externalId: id,
        handledAt: null,
        createdAt: writtenAt,
      },
    ]);
    const events = await storedEvents(tenantId);
    expect(events).toMatchObject([
      {
        type: "conversation.received",
        payload: { conversationId: conversation?.id },
        orderingKey: `in:${conversation?.id}`,
      },
    ]);
    // A fila e a auditoria não sabem quem é nem o que foi dito.
    const traces = JSON.stringify([
      events,
      await adminDb.auditLog.findMany({ where: { tenantId } }),
    ]);
    expect(traces).not.toMatch(/Ana Beatriz|marcar um corte|wamid/);
    expect(traces).not.toContain(digits(phone));
  });

  it("o mesmo aviso, repetido ou duas vezes ao mesmo tempo, entra uma vez só", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const notification = inboundWebhook(channel.externalId, { phone: digits(uniquePhone()) });
    const answers = await Promise.all(Array.from({ length: 4 }, () => deliver(notification)));
    answers.push(await deliver(notification));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    expect(await storedMessages(tenantId)).toHaveLength(1);
    expect(await storedEvents(tenantId)).toHaveLength(1);
    expect(await storedConversations(tenantId)).toHaveLength(1);
  });

  it("repetido depois que a equipe encerrou a conversa, não abre outra vazia", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const notification = inboundWebhook(channel.externalId, { phone: digits(uniquePhone()) });
    await deliver(notification);
    await adminDb.conversation.updateMany({ where: { tenantId }, data: { status: "closed" } });
    expect((await deliver(notification)).status).toBe(200);
    expect(await storedConversations(tenantId)).toMatchObject([{ status: "closed" }]);
  });

  it("várias no mesmo aviso, de pessoas diferentes, vão cada uma para a sua conversa", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const [ana, bia] = [digits(uniquePhone()), digits(uniquePhone())];
    await deliver(
      inboundWebhook(
        channel.externalId,
        { phone: ana, text: "Oi" },
        { phone: bia, text: "Olá" },
        { phone: ana, text: "Tem horário?" },
      ),
    );
    const conversations = await adminDb.conversation.findMany({
      where: { tenantId },
      include: { customer: true, messages: { orderBy: { id: "asc" } } },
    });
    const said = conversations.map(({ customer, messages }) => [
      customer.phone,
      messages.map(({ body }) => body),
    ]);
    expect(Object.fromEntries(said)).toEqual({
      [`+${ana}`]: ["Oi", "Tem horário?"],
      [`+${bia}`]: ["Olá"],
    });
  });

  it("um item que não se lê não derruba os outros", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const notification = inboundWebhook(
      channel.externalId,
      { phone: digits(uniquePhone()), id: "com espaço e acento é" },
      { phone: digits(uniquePhone()), text: "Oi" },
    );
    expect((await deliver(notification)).status).toBe(200);
    expect(await storedMessages(tenantId)).toMatchObject([{ body: "Oi" }]);
  });

  it("escrita em um relógio adiantado, vale a hora em que chegou", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const ahead = addMinutes(new Date(), 60);
    await deliver(inboundWebhook(channel.externalId, { phone: digits(uniquePhone()), at: ahead }));
    const [message] = await storedMessages(tenantId);
    expect(message?.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    ["de um número que ninguém cadastrou", async () => {}, "outro-numero"],
    [
      "de um número desligado",
      (tenantId: string) =>
        adminDb.messagingChannel.updateMany({ where: { tenantId }, data: { active: false } }),
    ],
    [
      "de um negócio suspenso",
      (id: string) => adminDb.tenant.update({ where: { id }, data: { status: "suspended" } }),
    ],
  ])("%s: aceita, para a Meta não repetir, e não guarda", async (_, prepare, number?: string) => {
    const { tenantId, channel } = await createOpenBusiness();
    await prepare(tenantId);
    const notification = inboundWebhook(number ?? channel.externalId, {
      phone: digits(uniquePhone()),
    });
    expect((await deliver(notification)).status).toBe(200);
    expect(await storedMessages(tenantId)).toEqual([]);
  });
});

describe("quem pode mandar avisos", () => {
  it.each([
    ["sem assinatura", null],
    ["com a assinatura de outro segredo", `sha256=${"0".repeat(64)}`],
  ])("%s, recusa com 401 e não guarda nada", async (_, signature) => {
    const { tenantId, channel } = await createOpenBusiness();
    const notification = inboundWebhook(channel.externalId, { phone: digits(uniquePhone()) });
    const answer = await deliver(notification, { signature });
    expect(answer).toMatchObject({ status: 401, body: { error: { code: "not_from_meta" } } });
    expect(await storedMessages(tenantId)).toEqual([]);
  });

  it("quem erra a assinatura muitas vezes é barrado, e os outros endereços não", async () => {
    const { channel } = await createOpenBusiness();
    const ip = uniqueIp();
    const notification = inboundWebhook(channel.externalId, { phone: digits(uniquePhone()) });
    for (let count = 0; count < INVALID_SIGNATURES.points; count += 1) {
      expect((await deliver(notification, { ip, signature: null })).status).toBe(401);
    }
    const blocked = await deliver(notification, { ip });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await deliver(notification)).status).toBe(200);
  });

  it("a Meta não gasta limite nenhum, por mais que mande", async () => {
    const ip = uniqueIp();
    const answers = await Promise.all(
      Array.from({ length: INVALID_SIGNATURES.points * 2 }, () =>
        deliver(inboundWebhook("numero-de-ninguem"), { ip }),
      ),
    );
    expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([200]));
  });

  it("não lê um corpo maior do que a Meta manda", async () => {
    expect((await deliver("x".repeat(5 * 1024 * 1024))).status).toBe(413);
  });

  it.each([
    ["com o segredo certo", process.env.WHATSAPP_VERIFY_TOKEN ?? "", "subscribe", 200],
    ["com outro segredo", "outro", "subscribe", 401],
    ["em outro modo", process.env.WHATSAPP_VERIFY_TOKEN ?? "", "unsubscribe", 401],
  ])("aperto de mão %s responde %s", async (_, token, mode, status) => {
    const query = new URLSearchParams({
      "hub.mode": mode,
      "hub.verify_token": token,
      "hub.challenge": "1158201444",
    });
    const response = await GET(new Request(`http://localhost:3000/api/webhooks/whatsapp?${query}`));
    expect(response.status).toBe(status);
    if (status === 200) expect(await response.text()).toBe("1158201444");
  });
});

describe("reconhecer quem escreveu", () => {
  it("com ou sem o nono dígito, é a mesma pessoa", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const { phone } = await createCustomer(tenantId, { phone: "+5511987654321" });
    for (const from of ["551187654321", "5511987654321"]) {
      await deliver(inboundWebhook(channel.externalId, { phone: from }));
    }
    expect(await adminDb.customer.count({ where: { tenantId, phone } })).toBe(1);
    expect(await storedConversations(tenantId)).toHaveLength(1);
  });

  it("quem já tem nome fica com ele, e quem não tem ganha o do WhatsApp", async () => {
    const { tenantId, channel, customer } = await createOpenBusiness();
    const unnamed = await createCustomer(tenantId, { name: null });
    for (const { phone } of [customer, unnamed]) {
      const from = digits(phone ?? "");
      await deliver(inboundWebhook(channel.externalId, { phone: from, name: "Apelido" }));
    }
    expect(await storedCustomers(tenantId)).toMatchObject([
      { name: "Cliente" },
      { name: "Apelido" },
    ]);
  });

  it("só pelo ID do WhatsApp também conversa", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const notification = () => inboundWebhook(channel.externalId, { userId: "BR.13491208655302" });
    await deliver(notification());
    await deliver(notification());
    expect(await storedConversations(tenantId)).toHaveLength(1);
    expect(await storedMessages(tenantId)).toHaveLength(2);
    expect(await adminDb.customer.findMany({ where: { tenantId, phone: null } })).toMatchObject([
      { whatsappUserId: "BR.13491208655302", name: "Bia" },
    ]);
  });

  it("quem tinha dois cadastros passa a ter um, com tudo o que era dos dois", async () => {
    const business = await createOpenBusiness();
    const { tenantId, channel, customer, service } = business;
    const userId = "BR.555";
    // Marcou pela página pública com o telefone, e escreveu só com o ID.
    const byPhone = await bookFor(business);
    await deliver(inboundWebhook(channel.externalId, { userId, text: "Oi", name: "Bia" }));
    const other = await adminDb.customer.findFirstOrThrow({
      where: { tenantId, whatsappUserId: userId },
    });
    const byId = await bookFor(business, { customer: { id: other.id }, startsAt: at("11:00") });
    const wait = { serviceId: service.id, earliestAt: at("15:00"), latestAt: at("16:00") };
    const { id: entryId } = await adminDb.waitlistEntry.create({
      data: { tenantId, customerId: other.id, ...wait },
    });
    await adminDb.customer.update({
      where: { id: other.id },
      data: { optedOutAt: new Date() },
    });

    // Agora a Meta manda os dois juntos.
    const phone = digits(customer.phone ?? "");
    await deliver(inboundWebhook(channel.externalId, { phone, userId, text: "Sou eu" }));

    expect(await storedCustomers(tenantId)).toMatchObject([
      { id: customer.id, phone: customer.phone, whatsappUserId: userId, name: "Cliente" },
    ]);
    const { optedOutAt } = await adminDb.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(optedOutAt).not.toBeNull();
    const theirs = { where: { tenantId, customerId: customer.id } };
    const appointments = await adminDb.appointment.findMany({ ...theirs, orderBy: { id: "asc" } });
    expect(appointments.map(({ id }) => id)).toEqual([byPhone.id, byId.id]);
    expect(await adminDb.waitlistEntry.findMany(theirs)).toMatchObject([{ id: entryId }]);
    expect(await adminDb.conversation.count(theirs)).toBe(1);
    expect(await storedMessages(tenantId)).toMatchObject([{ body: "Oi" }, { body: "Sou eu" }]);
    expect(await adminDb.customer.findUnique({ where: { id: other.id } })).toMatchObject({
      name: null,
      phone: null,
      whatsappUserId: null,
    });
  });

  it("se cada cadastro tinha uma conversa aberta, sobra uma, com as mensagens das duas", async () => {
    const { tenantId, channel, customer } = await createOpenBusiness();
    const phone = digits(customer.phone ?? "");
    const userId = "BR.777";
    await deliver(inboundWebhook(channel.externalId, { phone, text: "pelo telefone" }));
    await deliver(inboundWebhook(channel.externalId, { userId, text: "pelo ID" }));
    await adminDb.conversation.updateMany({
      where: { tenantId, customer: { whatsappUserId: userId } },
      data: { status: "waiting_human" },
    });
    await deliver(inboundWebhook(channel.externalId, { phone, userId, text: "os dois" }));

    const open = await adminDb.conversation.findMany({
      where: { tenantId, status: { not: "closed" } },
      include: { messages: true },
    });
    // Quem esperava por uma pessoa continua esperando.
    expect(open).toMatchObject([{ customerId: customer.id, status: "waiting_human" }]);
    expect(open[0]?.messages).toHaveLength(3);
  });

  it("o mesmo ID com um telefone novo é a mesma pessoa, e a resposta vai para o novo", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const [before, after] = [uniquePhone(), uniquePhone()];
    const { id } = await createCustomer(tenantId, { phone: before, whatsappUserId: "BR.999" });
    await deliver(inboundWebhook(channel.externalId, { phone: digits(after), userId: "BR.999" }));
    expect(await adminDb.customer.findUnique({ where: { id } })).toMatchObject({ phone: after });
    expect(await storedConversations(tenantId)).toMatchObject([{ customerId: id }]);
  });

  it("se o telefone novo já é de outro cadastro, vale o telefone, e só o ID muda de dono", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const old = await createCustomer(tenantId, { whatsappUserId: "BR.999" });
    const current = await createCustomer(tenantId);
    const phone = digits(current.phone ?? "");
    await deliver(inboundWebhook(channel.externalId, { phone, userId: "BR.999" }));
    expect(await adminDb.customer.findUnique({ where: { id: old.id } })).toMatchObject({
      phone: old.phone,
      whatsappUserId: null,
      anonymizedAt: null,
    });
    expect(await storedConversations(tenantId)).toMatchObject([{ customerId: current.id }]);
  });
});
