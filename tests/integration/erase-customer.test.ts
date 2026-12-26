import { randomUUID } from "node:crypto";
import { subDays } from "date-fns";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as readAppointment } from "@/app/api/appointments/[id]/route";
import { GET as readChat } from "@/app/api/conversations/[id]/route";
import { GET as listChats } from "@/app/api/conversations/route";
import { DELETE as erase } from "@/app/api/customers/[id]/route";
import { GET as searchCustomers } from "@/app/api/customers/route";
import { SYSTEM } from "@/server/modules/audit/record-audit";
import { receiveMessage } from "@/server/modules/conversations/receive";
import { listStuckEvents } from "@/server/modules/outbox/stuck-events";
import { eraseCustomer } from "@/server/modules/privacy/erase-customer";
import { NotFoundError } from "@/server/platform/errors";
import { signIn, visit } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { startChat } from "../support/conversation";
import { call } from "../support/http";
import { untilBlocking } from "../support/locks";
import { processEvents, recordingProvider } from "../support/outbox";
import { at, bookFor, NOW, THURSDAY } from "../support/scheduling";

const NAME = "Zuleica Quaresma";
const PHONE_DIGITS = "11955554321";
const PHONE = `+55${PHONE_DIGITS}`;
const USER_ID = "BR.zuleica";
const SECRET = "minha filha se chama Aurora";
const WAMID = `wamid.${PHONE_DIGITS}`;

let business: OpenBusinessFixture;
let tenantId: string;
beforeEach(async () => {
  business = await createOpenBusiness();
  tenantId = business.tenantId;
});

const createZuleica = () =>
  createCustomer(tenantId, { name: NAME, phone: PHONE, whatsappUserId: USER_ID });

const inbound = (overrides: Partial<Parameters<typeof receiveMessage>[1]> = {}) => ({
  externalId: WAMID,
  from: { phone: PHONE, whatsappUserId: USER_ID },
  profileName: NAME,
  sentAt: NOW,
  quotedId: null,
  text: SECRET,
  ...overrides,
});

/** Tudo o que o banco guarda do negócio, como texto. */
async function everythingStored(): Promise<string> {
  const tables = await adminDb.$queryRaw<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'tenant_id'`;
  const rows = [];
  for (const { name } of tables) {
    rows.push(
      ...(await adminDb.$queryRawUnsafe<{ row: string }[]>(
        `SELECT t::text AS row FROM ${name} t WHERE tenant_id = $1::uuid`,
        tenantId,
      )),
    );
  }
  return rows.map(({ row }) => row).join("\n");
}

const customerOf = (id: string) => adminDb.customer.findUniqueOrThrow({ where: { id } });
const messagesOf = (customerId: string) =>
  adminDb.message.findMany({
    where: { tenantId, conversation: { customerId } },
    orderBy: { id: "asc" },
  });

/** Já veio, conversou, espera vaga, tem um rascunho da IA e uma resposta na fila. */
async function createHistory() {
  const customer = await createZuleica();
  const mine = { ...business, customer };
  const appointment = await adminDb.appointment.create({
    data: appointmentData(mine, { startsAt: subDays(NOW, 7), status: "completed" }),
  });
  await receiveMessage(business.channel, inbound(), NOW);
  const conversation = await adminDb.conversation.findFirstOrThrow({
    where: { tenantId, customerId: customer.id },
  });
  await adminDb.conversation.update({
    where: { id: conversation.id },
    data: { status: "waiting_human", state: { plan: { goal: "book" } } },
  });
  const said = { tenantId, conversationId: conversation.id };
  const ours = { ...said, direction: "outbound" as const, body: `Oi, ${NAME}!` };
  await adminDb.message.createMany({
    data: [
      { ...ours, status: "sent", authorType: "system", externalId: `${WAMID}-2` },
      { ...ours, status: "draft", authorType: "ai" },
      { ...ours, status: "queued", authorType: "user" },
      {
        ...said,
        direction: "inbound",
        status: "received",
        authorType: "customer",
        body: `Sou a ${NAME}`,
        externalId: `${WAMID}-3`,
        quotedId: `${WAMID}-2`,
      },
    ],
  });
  await adminDb.aiRun.create({
    data: {
      ...said,
      provider: "fake",
      model: "fake",
      promptVersion: "v1",
      status: "succeeded",
      latencyMs: 1,
      output: { entities: { client_name: NAME } },
    },
  });
  await visit(business, PHONE);
  const window = { earliestAt: at("10:00"), latestAt: at("12:00") };
  await adminDb.waitlistEntry.create({
    data: { tenantId, customerId: customer.id, serviceId: business.service.id, ...window },
  });
  return { customer, appointment, conversation };
}

describe("apagar os dados de um cliente", () => {
  it("não deixa em nenhuma tabela quem a pessoa é nem o que ela disse", async () => {
    const { customer, appointment, conversation } = await createHistory();
    const before = await everythingStored();
    for (const trace of [NAME, PHONE_DIGITS, USER_ID, SECRET]) expect(before).toContain(trace);

    const cookie = await signIn(tenantId, { role: "owner" });
    const answer = await call(erase, "DELETE", { cookie, params: { id: customer.id } });
    expect(answer.status).toBe(204);

    const after = await everythingStored();
    for (const trace of [NAME, PHONE_DIGITS, USER_ID, SECRET]) expect(after).not.toContain(trace);
    expect(await customerOf(customer.id)).toMatchObject({ anonymizedAt: expect.any(Date) });
    // A agenda do negócio continua batendo.
    expect(
      await adminDb.appointment.findUniqueOrThrow({ where: { id: appointment.id } }),
    ).toMatchObject({ customerId: customer.id, status: "completed", priceCents: 50_00 });
    expect(
      await adminDb.conversation.findUniqueOrThrow({ where: { id: conversation.id } }),
    ).toMatchObject({ status: "closed", state: {} });
    // Nada do que ia sair sai, e nada do que chegou espera resposta.
    const messages = await messagesOf(customer.id);
    expect(messages.map(({ status }) => status)).toEqual([
      "received",
      "sent",
      "discarded",
      "discarded",
      "received",
    ]);
    expect(
      messages.filter(({ direction, handledAt }) => direction === "inbound" && !handledAt),
    ).toEqual([]);
    expect(await adminDb.waitlistEntry.findMany({ where: { tenantId } })).toMatchObject([
      { status: "cancelled" },
    ]);
  });

  it("fica registrado quem apagou, sem dizer de quem eram os dados", async () => {
    const customer = await createZuleica();
    const cookie = await signIn(tenantId, { role: "owner" });
    await call(erase, "DELETE", { cookie, params: { id: customer.id } });
    const member = await adminDb.membership.findFirstOrThrow({ where: { tenantId } });
    expect(
      await adminDb.auditLog.findMany({ where: { tenantId, action: "anonymized" } }),
    ).toMatchObject([
      {
        entityType: "customer",
        entityId: customer.id,
        actorType: "user",
        actorId: member.id,
        before: null,
        after: { reason: "requested" },
      },
    ]);
  });

  it("com horário marcado, recusa e nada muda", async () => {
    const customer = await createZuleica();
    const { id } = await adminDb.appointment.create({
      data: appointmentData(
        { ...business, customer },
        { startsAt: addMinutes(new Date(), 60), status: "pending_confirmation" },
      ),
    });
    const cookie = await signIn(tenantId, { role: "owner" });
    const refused = await call(erase, "DELETE", { cookie, params: { id: customer.id } });
    expect(refused).toMatchObject({ status: 409, body: { error: { code: "customer_expected" } } });
    expect(await customerOf(customer.id)).toMatchObject({ name: NAME, phone: PHONE });

    await adminDb.appointment.update({ where: { id }, data: { status: "cancelled" } });
    const accepted = await call(erase, "DELETE", { cookie, params: { id: customer.id } });
    expect(accepted.status).toBe(204);
  });

  it("só o dono apaga", async () => {
    const customer = await createZuleica();
    const cookie = await signIn(tenantId, { role: "admin" });
    const { status } = await call(erase, "DELETE", { cookie, params: { id: customer.id } });
    expect(status).toBe(403);
    expect(await customerOf(customer.id)).toMatchObject({ name: NAME });
  });

  it("quem já foi apagado não existe mais para a equipe", async () => {
    const { customer, appointment, conversation } = await createHistory();
    await adminDb.outboxEvent.create({
      data: {
        tenantId,
        type: "conversation.received",
        payload: { conversationId: conversation.id },
        dedupeKey: "parado",
        status: "dead",
      },
    });
    await eraseCustomer(tenantId, customer.id, SYSTEM, NOW);
    const cookie = await signIn(tenantId, { role: "owner" });

    const again = await call(erase, "DELETE", { cookie, params: { id: customer.id } });
    expect(again.status).toBe(404);
    const found = await call(searchCustomers, "GET", { cookie });
    expect(found.body.customers).toHaveLength(1);
    const chats = await call(listChats, "GET", { cookie, query: { status: "closed" } });
    expect(chats.body.conversations).toEqual([]);
    const chat = await call(readChat, "GET", { cookie, params: { id: conversation.id } });
    expect(chat.status).toBe(404);
    const details = await call(readAppointment, "GET", { cookie, params: { id: appointment.id } });
    expect(details.body.appointment).toMatchObject({
      customer: { name: null, phone: null, wasErased: true },
      canNotify: false,
    });
    const stuck = await listStuckEvents(tenantId);
    expect(stuck.events).toMatchObject([{ customer: null }]);
  });
});

describe("depois de apagar", () => {
  it("a mesma mensagem, entregue de novo pela Meta, não traz a pessoa de volta", async () => {
    const { customer } = await createHistory();
    await eraseCustomer(tenantId, customer.id, SYSTEM, NOW);
    await receiveMessage(business.channel, inbound(), addMinutes(NOW, 5));
    expect(await adminDb.customer.count({ where: { tenantId, phone: PHONE } })).toBe(0);
  });

  it("quem escreve de novo é um cliente novo, sem nada do que houve antes", async () => {
    const { customer } = await createHistory();
    await eraseCustomer(tenantId, customer.id, SYSTEM, NOW);
    const chat = startChat(business, { phone: PHONE, startsAt: addMinutes(NOW, 5) });
    expect(await chat.say("oi")).not.toBe("");
    const { customerId, messages } = await chat.stored();
    expect(customerId).not.toBe(customer.id);
    expect(messages).toHaveLength(2);
    expect((await customerOf(customer.id)).phone).toBeNull();
  });

  it("nada mais sai do que estava na fila", async () => {
    const { customer } = await createHistory();
    await eraseCustomer(tenantId, customer.id, SYSTEM, NOW);
    expect(await processEvents(tenantId, addMinutes(NOW, 1))).toEqual([]);
    const unfinished = { tenantId, status: { in: ["pending" as const, "processing" as const] } };
    const due = { ...unfinished, availableAt: { lte: addMinutes(NOW, 1) } };
    expect(await adminDb.outboxEvent.count({ where: due })).toBe(0);
  });
});

it("mensagem de mais de um mês não entra: o ID que a reconheceria pode ter vencido", async () => {
  await receiveMessage(business.channel, inbound({ sentAt: subDays(NOW, 31) }), NOW);
  expect(await adminDb.message.count({ where: { tenantId } })).toBe(0);
  await receiveMessage(business.channel, inbound({ sentAt: subDays(NOW, 29) }), NOW);
  expect(await adminDb.message.count({ where: { tenantId } })).toBe(1);
});

describe("ao mesmo tempo que", () => {
  /** Para quem apaga já com o cliente na mão, começa `work`, e só então deixa os dois seguirem. */
  async function duringErasure<T>(customerId: string, work: () => Promise<T>) {
    const { erasing, working } = await adminDb.$transaction(async (tx) => {
      // Quem apaga lê os horários depois de travar o cliente: para aqui.
      await tx.$executeRaw`LOCK TABLE phone_verifications IN ACCESS EXCLUSIVE MODE`;
      const erasing = eraseCustomer(tenantId, customerId, SYSTEM, NOW);
      await untilBlocking(tx, 1, "%phone_verifications%");
      const working = Promise.allSettled([work()]);
      await untilBlocking(tx, 2);
      return { erasing, working };
    });
    await erasing;
    const [outcome] = await working;
    return outcome;
  }

  it("alguém marca com o mesmo telefone: o horário é de um cadastro novo", async () => {
    const customer = await createZuleica();
    const booked = await duringErasure(customer.id, () =>
      bookFor(business, { customer: { name: NAME, phone: PHONE } }),
    );
    expect(booked.status).toBe("fulfilled");
    const [appointment] = await adminDb.appointment.findMany({ where: { tenantId } });
    expect(appointment?.customerId).not.toBe(customer.id);
    expect(await customerOf(appointment?.customerId ?? "")).toMatchObject({ phone: PHONE });
  });

  it("a equipe marca escolhendo o cliente da lista: ele não existe mais", async () => {
    const customer = await createZuleica();
    const booked = await duringErasure(customer.id, () =>
      bookFor(business, { customer: { id: customer.id } }),
    );
    expect(booked).toMatchObject({ status: "rejected", reason: expect.any(NotFoundError) });
    expect(await adminDb.appointment.count({ where: { tenantId } })).toBe(0);
  });

  it("a pessoa escreve: a mensagem é de um cadastro novo", async () => {
    const customer = await createZuleica();
    await duringErasure(customer.id, () =>
      receiveMessage(business.channel, inbound({ externalId: `wamid.${randomUUID()}` }), NOW),
    );
    const [message] = await adminDb.message.findMany({
      where: { tenantId },
      include: { conversation: true },
    });
    expect(message?.conversation.customerId).not.toBe(customer.id);
  });

  it("uma resposta sai: o ID dela, que traz o telefone, não fica", async () => {
    const chat = startChat(business, { phone: PHONE });
    await chat.write("oi");
    const { customerId } = await chat.stored();
    const { sent, resolveProvider } = recordingProvider();
    const provider = resolveProvider();
    const answers = await chat.receive({
      resolveProvider: () => ({
        name: "fake",
        async send(...sending) {
          // Depois de lida para sair e antes de se anotar que saiu.
          await eraseCustomer(tenantId, customerId, SYSTEM, NOW);
          const { externalId } = await provider.send(...sending);
          return { externalId: `${externalId}:${PHONE}` };
        },
      }),
    });
    expect(answers).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(await everythingStored()).not.toContain(PHONE_DIGITS);
  });

  it("um lembrete sai: ele não reabre a conversa", async () => {
    const customer = await createZuleica();
    const { id } = await bookFor(business, { customer: { id: customer.id } });
    const [reminder] = await adminDb.reminder.findMany({
      where: { tenantId, appointmentId: id },
      orderBy: { dueAt: "asc" },
    });
    const dueAt = reminder?.dueAt ?? NOW;
    const { resolveProvider } = recordingProvider();
    const provider = resolveProvider();
    const processing = {
      resolveProvider: () => ({
        name: "fake" as const,
        async send(...sending: Parameters<typeof provider.send>) {
          await adminDb.appointment.update({ where: { id }, data: { status: "cancelled" } });
          await eraseCustomer(tenantId, customer.id, SYSTEM, dueAt);
          return provider.send(...sending);
        },
      }),
    };
    await processEvents(tenantId, dueAt, processing);
    // A primeira tentativa não teve onde anotar o envio. A segunda conclui, sem mandar de novo.
    const { sent, resolveProvider: quiet } = recordingProvider();
    await processEvents(tenantId, addMinutes(dueAt, 30), { resolveProvider: quiet });
    expect(sent).toEqual([]);
    expect(await adminDb.message.count({ where: { tenantId } })).toBe(0);
    const { status } = await adminDb.outboxEvent.findFirstOrThrow({
      where: { tenantId, dedupeKey: `reminder.due:${reminder?.id}` },
    });
    expect(status).toBe("done");
    expect(await everythingStored()).not.toContain(PHONE_DIGITS);
  });
});

it("apagar um não mexe no outro", async () => {
  const kept = await createCustomer(tenantId, { name: "Quem fica" });
  const { id } = await bookFor(business, {
    customer: { id: kept.id },
    startsAt: at("15:00", THURSDAY),
  });
  const chat = startChat(business, { phone: kept.phone });
  await chat.say("oi");
  const before = await chat.stored();
  const { customer } = await createHistory();
  await eraseCustomer(tenantId, customer.id, SYSTEM, NOW);
  expect(await chat.stored()).toEqual(before);
  expect(await customerOf(kept.id)).toMatchObject({ name: "Quem fica", anonymizedAt: null });
  expect(await adminDb.appointment.findUniqueOrThrow({ where: { id } })).toMatchObject({
    status: "confirmed",
  });
});
