import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/webhooks/whatsapp/route";
import type { Prisma } from "@/generated/prisma/client";
import { SYSTEM } from "@/server/modules/audit/record-audit";
import { queueMessage } from "@/server/modules/conversations/outgoing";
import { receiveMessage } from "@/server/modules/conversations/receive";
import { updateCustomer } from "@/server/modules/customers/directory";
import type { Contact } from "@/server/modules/messaging/provider";
import { INVALID_SIGNATURES } from "@/server/modules/messaging/whatsapp/admit-meta";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { withTenant } from "@/server/platform/db";
import { expectDeadlock } from "../support/deadlocks";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
  uniquePhone,
} from "../support/fixtures";
import { uniqueIp } from "../support/http";
import { untilBlocking, untilQueuedFor } from "../support/locks";
import { processEvents } from "../support/outbox";
import {
  allowed,
  at,
  bookFor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
  storedEvents,
} from "../support/scheduling";
import { deliver } from "../support/webhook";
import { inboundWebhook } from "../support/whatsapp";

// Continua fazendo o que faz. Um teste o interrompe, como o banco faria.
vi.mock("@/server/modules/conversations/receive", { spy: true });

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

  it("uma que o banco não guardou: pede o aviso de novo, sem perder nem dobrar as outras", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const phone = digits(uniquePhone());
    const texts = ["primeira", "segunda", "terceira"];
    const notification = inboundWebhook(
      channel.externalId,
      ...texts.map((text) => ({ phone, text })),
    );
    const bodies = async () => (await storedMessages(tenantId)).map(({ body }) => body).sort();

    vi.mocked(receiveMessage).mockRejectedValueOnce(new Error("o banco caiu"));
    expect((await deliver(notification)).status).toBe(500);
    expect(await bodies()).toEqual(["segunda", "terceira"]);
    expect((await deliver(notification)).status).toBe(200);
    expect(await bodies()).toEqual([...texts].sort());
  });

  it("desfeita pelo banco em um impasse, tenta de novo: não espera a Meta repetir", async () => {
    expectDeadlock();
    const { tenantId, channel, customer } = await createOpenBusiness();
    const phone = digits(customer.phone ?? "");
    await deliver(inboundWebhook(channel.externalId, { phone, text: "Oi" }));

    let arriving: ReturnType<typeof deliver> | undefined;
    await adminDb.$transaction(async (tx) => {
      // Assim quem descobre o impasse é quem recebe a mensagem, um segundo depois de parar.
      await tx.$executeRaw`SET LOCAL deadlock_timeout = '10s'`;
      // Na ordem contrária à do app, que ninguém deveria usar.
      await tx.$executeRaw`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      arriving = deliver(inboundWebhook(channel.externalId, { phone, text: "Tem horário?" }));
      await untilBlocking(tx);
      // Só passa daqui quando o banco desfaz a outra, que já tinha o cliente.
      await tx.$executeRaw`SELECT 1 FROM customers WHERE id = ${customer.id}::uuid FOR UPDATE`;
    });
    expect((await arriving)?.status).toBe(200);
    const bodies = (await storedMessages(tenantId)).map(({ body }) => body);
    expect(bodies.sort()).toEqual(["Oi", "Tem horário?"]);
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

  it("não lê um corpo maior do que a Meta manda, nem o de quem nem tentou assinar", async () => {
    const huge = "x".repeat(5 * 1024 * 1024);
    expect((await deliver(huge)).status).toBe(413);
    for (const signature of [null, "", "sha1=abc", `sha256=${"0".repeat(63)}g`]) {
      expect((await deliver(huge, { signature })).status).toBe(401);
    }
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
  /** Mensagens e respostas com a hora escolhida, em minutos a partir de agora. */
  const talk = ({ tenantId, channel }: OpenBusinessFixture) => ({
    write(from: Contact, minute: number, text: string) {
      const now = addMinutes(NOW, minute);
      const externalId = `wamid.${randomUUID()}`;
      const message = { externalId, from, profileName: null, sentAt: now, quotedId: null, text };
      return receiveMessage(channel, message, now);
    },
    work: (minute: number) => processEvents(tenantId, addMinutes(NOW, minute)),
  });

  /** Conversa até o robô perguntar, e responde "sim" e "parar" juntos no minuto 4. */
  async function agreeAndStop(business: OpenBusinessFixture, from: Contact, texts: string[]) {
    const { write, work } = talk(business);
    let replies = "";
    for (const [turn, text] of texts.entries()) {
      await write(from, turn * 2, text);
      replies = JSON.stringify(await work(turn * 2 + 1));
    }
    expect(replies).toContain("Responda SIM ou NÃO");
    await write(from, 4, "sim\nparar");
  }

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
    // Ela pediu para não receber avisos: sem poder avisar, não há o que esperar.
    expect(await adminDb.waitlistEntry.findMany(theirs)).toMatchObject([
      { id: entryId, status: "cancelled" },
    ]);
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

  it("o resumo foi para quem só tinha o ID, e o sim chega com o telefone: marca", async () => {
    const business = await createOpenBusiness();
    const { tenantId, channel, customer } = business;
    const { phone } = customer;
    const whatsappUserId = "BR.888";
    const say = async (from: Contact, minute: number, text: string) => {
      const now = addMinutes(NOW, minute);
      const externalId = `wamid.${randomUUID()}`;
      await receiveMessage(
        channel,
        { externalId, from, profileName: null, sentAt: now, quotedId: null, text },
        now,
      );
      return JSON.stringify(await processEvents(tenantId, addMinutes(now, 1)));
    };
    await say({ phone, whatsappUserId: null }, 0, "oi");
    expect(await say({ phone: null, whatsappUserId }, 5, "agendar\nquinta às 10h")).toContain(
      "Posso marcar?",
    );
    expect(await say({ phone, whatsappUserId }, 10, "sim")).toContain("Marcado:");
    expect(await storedAppointments(tenantId)).toMatchObject([
      { customerId: customer.id, startsAt: at("10:00") },
    ]);
  });

  it("os cadastros viraram um enquanto o sim era gravado: marca uma vez, para o que ficou", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer, professional } = business;
    const { write, work } = talk(business);
    const whatsappUserId = "BR.888";

    await write({ phone: null, whatsappUserId }, 0, "agendar\nquinta às 10h");
    expect(JSON.stringify(await work(1))).toContain("Posso marcar?");
    await write({ phone: null, whatsappUserId }, 2, "sim");
    const working = await adminDb.$transaction(async (tx) => {
      // O turno já leu a conversa e espera a agenda para marcar.
      await tx.$executeRaw`SELECT app.lock_agenda(${professional.id}::uuid)`;
      const interrupted = work(3);
      await untilQueuedFor(professional.id);
      await write({ phone: customer.phone, whatsappUserId }, 4, "👍");
      return { interrupted };
    });
    const replies = [...(await working.interrupted), ...(await work(5))];
    expect(JSON.stringify(replies).match(/Marcado:/g)).toHaveLength(1);
    expect(await storedAppointments(tenantId)).toMatchObject([{ customerId: customer.id }]);
  });

  it.each([
    ["agendar", "Marcado"],
    ["remarcar", "Remarcado"],
  ])("%s e parar enquanto os cadastros viram um: faz os dois", async (command, done) => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    const { write, work } = talk(business);
    const { phone } = customer;
    const whatsappUserId = "BR.777";
    const { id } = await createCustomer(tenantId, { phone: null, whatsappUserId });
    const { id: theirs } = await bookFor(business, { startsAt: at("15:00"), customer: { id } });
    await bookFor(business);

    await write({ phone, whatsappUserId: null }, 0, command);
    await work(1);
    await write({ phone, whatsappUserId: null }, 2, "quinta às 11h");
    expect(JSON.stringify(await work(3))).toContain("Responda SIM ou NÃO");
    await write({ phone, whatsappUserId: null }, 4, "sim\nparar");
    const { merging, working } = await adminDb.$transaction(async (tx) => {
      // Quem junta os cadastros para aqui, já com os dois na mão.
      await tx.$executeRaw`SELECT 1 FROM appointments WHERE id = ${theirs}::uuid FOR UPDATE`;
      const merging = write({ phone, whatsappUserId }, 4, "👍").catch((error: unknown) => error);
      await untilBlocking(tx);
      const working = work(5);
      await untilBlocking(tx, 2);
      return { merging, working };
    });
    expect(await merging).toBeUndefined();
    const replies = JSON.stringify(await working);
    expect(replies).toContain("não vai mais receber");
    expect(replies).toContain(`${done}: Corte com Rita, quinta-feira, 04/03, às 11:00`);
    expect(await storedAppointments(tenantId)).toMatchObject(
      ["15:00", "10:00", "11:00"].map((time) => ({ customerId: customer.id, startsAt: at(time) })),
    );
    const [kept] = await storedCustomers(tenantId);
    expect(kept).toMatchObject({ id: customer.id, optedOutAt: expect.any(Date) });
  });

  it.each([
    ["remarcar", ["remarcar", "quinta às 11h"], "Remarcado"],
    ["cancelar", ["cancelar"], "Cancelado"],
  ])("%s e parar no cadastro que some, enquanto os dois viram um", async (_, texts, done) => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    const { write, work } = talk(business);
    const { phone } = customer;
    const whatsappUserId = "BR.444";
    const onlyId = { phone: null, whatsappUserId };
    const { id } = await createCustomer(tenantId, onlyId);
    await bookFor(business, { customer: { id } });

    await agreeAndStop(business, onlyId, texts);
    const { merging, working } = await adminDb.$transaction(async (tx) => {
      // Quem muda o horário para aqui, já com ele na mão.
      await tx.$executeRaw`SELECT 1 FROM reminders WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      const working = work(5);
      await untilBlocking(tx);
      const merging = write({ phone, whatsappUserId }, 4, "👍").catch((error: unknown) => error);
      await untilBlocking(tx, 2);
      return { merging, working };
    });
    expect(await merging).toBeUndefined();
    const replies = JSON.stringify(await working);
    expect(replies).toContain("não vai mais receber");
    expect(replies).toContain(`${done}: Corte com Rita, quinta-feira, 04/03`);
    const appointments = await storedAppointments(tenantId);
    expect(new Set(appointments.map((moved) => moved.customerId))).toEqual(new Set([customer.id]));
    expect(await storedCustomers(tenantId)).toMatchObject([
      { id: customer.id, whatsappUserId, optedOutAt: expect.any(Date) },
    ]);
  });

  it.each(["chega o ID dela pela primeira vez", "a equipe corrige o telefone dela"])(
    "remarcar e parar enquanto %s: um espera o outro, e valem os dois",
    async (news) => {
      const business = await createOpenBusiness();
      const { tenantId, customer } = business;
      const { write, work } = talk(business);
      const { id, phone } = customer;
      await bookFor(business);
      await agreeAndStop(business, { phone, whatsappUserId: null }, ["remarcar", "quinta às 11h"]);

      const isStaff = news.startsWith("a equipe");
      const after = { phone: isStaff ? uniquePhone() : phone, whatsappUserId: "BR.333" };
      const change = async () => {
        if (!isStaff) return write(after, 4, "👍");
        await updateCustomer(tenantId, id, { phone: after.phone }, staffActor());
      };
      const { changing, working } = await adminDb.$transaction(async (tx) => {
        // Quem muda o cadastro para aqui, com ele na mão e o dado novo por gravar.
        await tx.$executeRaw`SELECT 1 FROM customers WHERE id = ${id}::uuid FOR KEY SHARE`;
        const changing = change().catch((error: unknown) => error);
        await untilBlocking(tx);
        const working = work(5);
        await untilBlocking(tx, 2);
        return { changing, working };
      });
      expect(await changing).toBeUndefined();
      expect(JSON.stringify(await working)).toContain("Remarcado: Corte com Rita, quinta-feira");
      expect(await storedCustomers(tenantId)).toMatchObject([
        { id, phone: after.phone, optedOutAt: expect.any(Date) },
      ]);
    },
  );

  it("responder enquanto os cadastros viram um não trava nenhum dos dois", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    const { write, work } = talk(business);
    const { phone } = customer;
    const whatsappUserId = "BR.666";
    await createCustomer(tenantId, { phone: null, whatsappUserId });

    await write({ phone, whatsappUserId: null }, 0, "oi");
    const { merging, working } = await adminDb.$transaction(async (tx) => {
      // Quem responde para aqui, já com a conversa na mão.
      await tx.$executeRaw`SELECT 1 FROM messages WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      const working = work(1);
      await untilBlocking(tx);
      const merging = write({ phone, whatsappUserId }, 1, "👍").catch((error: unknown) => error);
      await untilBlocking(tx, 2);
      return { merging, working };
    });
    expect(await merging).toBeUndefined();
    expect(JSON.stringify(await working)).toContain("Como posso ajudar?");
  });

  it.each([
    ["fica", 1],
    // A primeira tentativa lê o cadastro antigo; a segunda, o que ficou.
    ["some", 2],
  ])(
    "o aviso é do cadastro que %s, e os dois viram um: entra na conversa certa, sem travar",
    async (fate, attempts) => {
      const business = await createOpenBusiness();
      const { tenantId, customer } = business;
      const { write, work } = talk(business);
      const whatsappUserId = "BR.555";
      const other = await createCustomer(tenantId, { phone: null, whatsappUserId });
      await write({ phone: null, whatsappUserId }, 0, "oi");
      await work(1);
      const { id } = fate === "fica" ? customer : other;
      const { id: appointmentId } = await bookFor(business, { customer: { id } });
      const byStaff = { actor: staffActor(), authorize: allowed };
      await cancelAppointment({ tenantId, appointmentId, ...byStaff }, addMinutes(NOW, 2));

      const { merging, working } = await adminDb.$transaction(async (tx) => {
        // Quem junta para aqui, já com os dois cadastros na mão.
        await tx.$executeRaw`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
        const from = { phone: customer.phone, whatsappUserId };
        const merging = write(from, 2, "👍").catch((error: unknown) => error);
        await untilBlocking(tx);
        const working = work(3);
        await untilBlocking(tx, 2);
        return { merging, working };
      });
      expect(await merging).toBeUndefined();
      const sent = [...(await working), ...(await work(5))];
      const notices = sent.filter(({ content }) => content.kind === "appointment_notice");
      expect(notices).toHaveLength(1);
      expect(await storedEvents(tenantId, "appointment.changed")).toMatchObject([
        { status: "done", attempts },
      ]);
      const [conversation, ...others] = await storedConversations(tenantId);
      expect(others).toEqual([]);
      expect(conversation).toMatchObject({ customerId: customer.id });
      const history = (await storedMessages(tenantId)).map(({ body }) => body);
      expect(history.filter((body) => body?.includes("foi cancelado"))).toHaveLength(1);
    },
  );

  it("anotar que uma resposta saiu não espera por quem está com a conversa", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    const { write, work } = talk(business);
    await write({ phone: customer.phone, whatsappUserId: null }, 0, "oi");
    await work(0);
    const [conversation] = await storedConversations(tenantId);
    const conversationId = conversation?.id ?? "";
    const reply = { tenantId, conversationId, text: "Já vejo.", author: SYSTEM };
    await withTenant(tenantId, (db) => queueMessage(db, reply, NOW));

    await adminDb.$transaction(async (tx) => {
      // Quem junta dois cadastros segura as conversas, e ainda vai precisar das mensagens.
      await tx.$executeRaw`SELECT 1 FROM conversations WHERE id = ${conversationId}::uuid FOR UPDATE`;
      expect(await work(1)).toMatchObject([{ content: { text: "Já vejo." } }]);
    });
    expect((await storedMessages(tenantId)).at(-1)).toMatchObject({ status: "sent" });
  });

  it("escrever enquanto os cadastros viram um: a mensagem vai para o que ficou", async () => {
    const { tenantId, channel, customer } = await createOpenBusiness();
    const phone = digits(customer.phone ?? "");
    const userId = "BR.999";
    await deliver(inboundWebhook(channel.externalId, { phone }));
    await deliver(inboundWebhook(channel.externalId, { userId }));

    const answers: ReturnType<typeof deliver>[] = [];
    await adminDb.$transaction(async (tx) => {
      // Quem junta para aqui, com os cadastros e as conversas já na mão.
      await tx.$executeRaw`SELECT 1 FROM messages WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      for (const sender of [{ phone, userId }, { userId }]) {
        answers.push(deliver(inboundWebhook(channel.externalId, sender)));
        await untilBlocking(tx, answers.length);
      }
    });
    expect((await Promise.all(answers)).map(({ status }) => status)).toEqual([200, 200]);
    const open = await adminDb.conversation.findMany({
      where: { tenantId, status: { not: "closed" } },
      include: { messages: true },
    });
    expect(open).toMatchObject([{ customerId: customer.id }]);
    expect(open[0]?.messages).toHaveLength(4);
  });

  it("escrever de um telefone novo enquanto os cadastros viram um não trava a mensagem seguinte", async () => {
    const { tenantId, channel, customer } = await createOpenBusiness();
    const userId = "BR.999";
    const other = await createCustomer(tenantId, { phone: null, whatsappUserId: userId });
    const phone = uniquePhone();
    const lock = (tx: Prisma.TransactionClient, id: string) =>
      tx.$executeRaw`SELECT 1 FROM customers WHERE id = ${id}::uuid FOR NO KEY UPDATE`;

    const { arriving, following } = await adminDb.$transaction(async (tx) => {
      // Quem junta os cadastros está terminando: o ID já passou para o que fica.
      const gone = { name: null, whatsappUserId: null, anonymizedAt: new Date() };
      await tx.customer.update({ where: { id: other.id }, data: gone });
      await tx.customer.update({ where: { id: customer.id }, data: { whatsappUserId: userId } });
      const arriving = deliver(
        inboundWebhook(channel.externalId, { phone: digits(phone), userId }),
      );
      await untilBlocking(tx);
      // A seguinte, com o telefone antigo e o ID, ainda vê os dois e os trava nesta ordem.
      const following = adminDb.$transaction(async (next) => {
        await next.$executeRaw`SET LOCAL deadlock_timeout = '10s'`;
        await lock(next, customer.id);
        await untilBlocking(next);
        await lock(next, other.id);
      });
      await untilBlocking(tx, 2);
      return { arriving, following };
    });
    await following;
    expect((await arriving).status).toBe(200);
    expect(await adminDb.customer.findUnique({ where: { id: customer.id } })).toMatchObject({
      phone,
      whatsappUserId: userId,
    });
    expect(await storedMessages(tenantId)).toHaveLength(1);
  });

  it("o telefone por um aviso e o ID por outro, no mesmo instante: um cadastro só, sem erro", async () => {
    const { tenantId, channel, customer } = await createOpenBusiness();
    const phone = digits(customer.phone ?? "");
    const userId = "BR.999";
    let arriving: ReturnType<typeof deliver> | undefined;
    await adminDb.$transaction(async (tx) => {
      // O outro aviso está cadastrando o ID, e este ainda não o vê.
      await tx.customer.create({ data: { tenantId, whatsappUserId: userId } });
      arriving = deliver(inboundWebhook(channel.externalId, { phone, userId }));
      await untilBlocking(tx);
    });
    expect((await arriving)?.status).toBe(200);
    expect(await storedCustomers(tenantId)).toMatchObject([
      { id: customer.id, phone: customer.phone, whatsappUserId: userId },
    ]);
    expect(await storedMessages(tenantId)).toHaveLength(1);
  });

  it("juntar os cadastros enquanto o robô grava uma resposta não trava os dois", async () => {
    const { tenantId, channel, customer } = await createOpenBusiness();
    const phone = digits(customer.phone ?? "");
    const userId = "BR.999";
    await deliver(inboundWebhook(channel.externalId, { phone }));
    await deliver(inboundWebhook(channel.externalId, { userId }));
    const conversations = await storedConversations(tenantId);

    let merging: ReturnType<typeof deliver> | undefined;
    await adminDb.$transaction(async (tx) => {
      // Assim quem descobriria o impasse é quem está juntando.
      await tx.$executeRaw`SET LOCAL deadlock_timeout = '10s'`;
      await tx.$executeRaw`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      merging = deliver(inboundWebhook(channel.externalId, { phone, userId }));
      await untilBlocking(tx);
      await tx.message.updateMany({ where: { tenantId }, data: { handledAt: new Date() } });
    });
    expect((await merging)?.status).toBe(200);
    expect(conversations).toHaveLength(2);
    expect(
      await adminDb.conversation.count({ where: { tenantId, status: { not: "closed" } } }),
    ).toBe(1);
  });

  it("remarcar enquanto os cadastros viram um não trava nenhum dos dois", async () => {
    const business = await createOpenBusiness();
    const { tenantId, channel, customer } = business;
    const userId = "BR.999";
    const { id } = await createCustomer(tenantId, { phone: null, whatsappUserId: userId });
    const { id: appointmentId } = await bookFor(business, { customer: { id } });

    let moving: Promise<unknown> | undefined;
    let merging: ReturnType<typeof deliver> | undefined;
    await adminDb.$transaction(async (tx) => {
      // Quem remarca para aqui, com o agendamento antigo na mão e o novo por gravar.
      await tx.$executeRaw`SELECT 1 FROM reminders WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      const change = { tenantId, appointmentId, actor: staffActor(), authorize: allowed };
      const wish = { ...change, source: "panel" as const, startsAt: at("15:00") };
      moving = rescheduleAppointment(wish, newRequest(), NOW).catch((error: unknown) => error);
      await untilBlocking(tx);
      const phone = digits(customer.phone ?? "");
      merging = deliver(inboundWebhook(channel.externalId, { phone, userId }));
      await untilBlocking(tx, 2);
    });
    expect(await moving).toMatchObject({ startsAt: at("15:00") });
    expect((await merging)?.status).toBe(200);
    expect(await storedAppointments(tenantId)).toMatchObject([
      { customerId: customer.id, status: "rescheduled" },
      { customerId: customer.id, status: "confirmed" },
    ]);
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
