import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as close } from "@/app/api/conversations/[id]/close/route";
import { POST as reply } from "@/app/api/conversations/[id]/messages/route";
import { POST as release } from "@/app/api/conversations/[id]/release/route";
import { GET as read } from "@/app/api/conversations/[id]/route";
import { POST as take } from "@/app/api/conversations/[id]/take/route";
import { GET as list } from "@/app/api/conversations/route";
import type { Interpret } from "@/server/modules/ai/interpreter";
import { receiveMessage } from "@/server/modules/conversations/receive";
import type { RouteHandler } from "@/server/platform/http/route";
import { interpretation } from "../support/ai";
import { signIn } from "../support/api";
import { startChat, type Chat } from "../support/conversation";
import {
  addMinutes,
  adminDb,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call, type Method } from "../support/http";

// As rotas usam o relógio de verdade. O das conversas parte dele e anda uns segundos à frente:
// por isso a mensagem da equipe é procurada pelo ID, e não pela posição.

const DRAFT = "Oi, Bia! A equipe já vai ver a cobrança e te responde por aqui.";
/** Com identidade: a tela não mostra de novo a que já foi usada ou dispensada. */
const suggestion = { id: expect.any(String), text: DRAFT };

/** Uma IA que passa tudo para a equipe, com este rascunho. */
const cautious: Interpret = () =>
  Promise.resolve({
    kind: "understood",
    interpretation: interpretation({
      intent: "other",
      category: "suporte",
      priority: "alta",
      needs_human: true,
      draft_reply: DRAFT,
    }),
  });

let business: OpenBusinessFixture;
let cookie: string;
let memberId: string;
beforeAll(async () => {
  business = await createOpenBusiness();
  cookie = await signIn(business.tenantId, { role: "admin" });
  ({ id: memberId } = await adminDb.membership.findFirstOrThrow({
    where: { tenantId: business.tenantId },
  }));
});

const asStaff = (route: RouteHandler, method: Method, options: object = {}) =>
  call(route, method, { cookie, ...options });

const open = async (id: string, query?: Record<string, string>) =>
  (await asStaff(read, "GET", { params: { id }, query })).body.conversation;

/** Alguém que escreveu, foi passado para a equipe e deixou um rascunho esperando. */
async function waiting(): Promise<{ chat: Chat; id: string }> {
  const chat = startChat(business, { interpret: cautious, startsAt: new Date() });
  await chat.say("tem uma coisa estranha na minha conta");
  return { chat, id: (await chat.stored()).id };
}

/** Quem responde tem na tela a última mensagem do cliente. */
const send = async (id: string, text: string, key?: string) => {
  const { lastReceivedId } = await open(id);
  return asStaff(reply, "POST", { params: { id }, body: { text, lastReceivedId }, key });
};

const messageOf = ({ messages }: { messages: { id: string }[] }, id: string) =>
  messages.find((message) => message.id === id);

const auditOf = (id: string) =>
  adminDb.auditLog.findMany({ where: { entityId: id }, orderBy: { id: "asc" } });

describe("ver as conversas", () => {
  it("a lista traz quem espera pela equipe, com o que foi dito por último", async () => {
    const { chat, id } = await waiting();
    await chat.say("oi?");
    const { body } = await asStaff(list, "GET", { query: { status: "waiting_human" } });
    const [first] = body.conversations;
    expect(first).toEqual({
      id,
      status: "waiting_human",
      category: "suporte",
      priority: "alta",
      lastMessageAt: expect.any(String),
      customer: { id: expect.any(String), name: "Bia", phone: chat.phone },
      assignedTo: null,
      lastMessage: { direction: "inbound", text: "oi?" },
    });
  });

  it("filtra por situação, e sem filtro não traz as encerradas", async () => {
    const own = await createOpenBusiness();
    const session = await signIn(own.tenantId, { role: "owner" });
    const ids: Record<string, string> = {};
    for (const status of ["automated", "waiting_human", "human", "closed"] as const) {
      const chat = startChat(own, { startsAt: new Date() });
      await chat.say("oi");
      const { id } = await chat.stored();
      await adminDb.conversation.update({ where: { id }, data: { status } });
      ids[status] = id;
    }
    const idsWhere = async (query?: Record<string, string>) => {
      const { body } = await call(list, "GET", { cookie: session, query });
      return body.conversations.map(({ id }: { id: string }) => id).sort();
    };
    expect(await idsWhere()).toEqual([ids.automated, ids.waiting_human, ids.human].sort());
    expect(await idsWhere({ status: "closed" })).toEqual([ids.closed]);
    expect((await call(list, "GET", { cookie: session, query: { status: "x" } })).status).toBe(422);
  });

  it("as que esperam pela equipe vêm pela prioridade e, depois, por quem espera há mais tempo", async () => {
    const { tenantId, channel } = await createOpenBusiness();
    const session = await signIn(tenantId, { role: "owner" });
    const start = new Date("2027-03-01T12:00:00Z");
    const arrivals = [
      ["baixa", "financeiro", 0],
      ["media", "agendamento", 1],
      ["alta", "suporte", 3],
      ["alta", "agendamento", 2],
    ] as const;
    for (const [priority, category, minute] of arrivals) {
      const { id: customerId } = await adminDb.customer.create({
        data: { tenantId, name: `${priority} ${minute}` },
      });
      const data = { tenantId, channelId: channel.id, customerId, priority, category };
      const lastMessageAt = addMinutes(start, minute);
      await adminDb.conversation.create({
        data: { ...data, status: "waiting_human", lastMessageAt },
      });
    }
    const namesWhere = async (query: Record<string, string>) => {
      const { body } = await call(list, "GET", { cookie: session, query });
      return body.conversations.map(
        ({ customer }: { customer: { name: string } }) => customer.name,
      );
    };
    const waitingOnes = { status: "waiting_human" };
    expect(await namesWhere(waitingOnes)).toEqual(["alta 2", "alta 3", "media 1", "baixa 0"]);
    expect(await namesWhere({ ...waitingOnes, category: "agendamento" })).toEqual([
      "alta 2",
      "media 1",
    ]);
    expect(await namesWhere({ priority: "alta" })).toEqual(["alta 3", "alta 2"]);
    const wrong = { cookie: session, query: { category: "fofoca" } };
    expect((await call(list, "GET", wrong)).status).toBe(422);
  });

  it("de 50 em 50, sem pular nem repetir, mesmo com horários iguais", async () => {
    const own = await createOpenBusiness();
    const session = await signIn(own.tenantId, { role: "owner" });
    const { tenantId, channel } = own;
    const customers = await adminDb.customer.createManyAndReturn({
      data: Array.from({ length: 53 }, (_, index) => ({ tenantId, name: `Cliente ${index}` })),
    });
    const lastMessageAt = new Date();
    await adminDb.conversation.createMany({
      data: customers.map(({ id: customerId }) => ({
        tenantId,
        channelId: channel.id,
        customerId,
        lastMessageAt,
      })),
    });
    const page = async (query?: Record<string, string>): Promise<string[]> => {
      const { body } = await call(list, "GET", { cookie: session, query });
      return body.conversations.map(({ id }: { id: string }) => id);
    };
    const first = await page();
    const second = await page({ after: first.at(-1) ?? "" });
    expect([first.length, second.length]).toEqual([50, 3]);
    expect(new Set([...first, ...second]).size).toBe(53);
  });

  it("a conversa traz o histórico na ordem e o rascunho à parte", async () => {
    const { chat, id } = await waiting();
    const conversation = await open(id);
    expect(conversation).toMatchObject({
      id,
      status: "waiting_human",
      handoffReason: "sensitive",
      draft: suggestion,
      customer: { phone: chat.phone },
      messages: [
        {
          direction: "inbound",
          status: "received",
          author: { type: "customer", member: null },
          text: "tem uma coisa estranha na minha conta",
        },
        { direction: "outbound", status: "sent", author: { type: "system", member: null } },
      ],
    });
    expect(conversation.lastReceivedId).toBe(conversation.messages[0].id);
    // O ID da Meta traz o telefone codificado: não sai daqui.
    expect(JSON.stringify(conversation)).not.toContain("wamid");
    const received = new Date(conversation.messages[0].createdAt);
    expect(conversation.replyUntil).toBe(addMinutes(received, 24 * 60).toISOString());
  });

  it("o histórico antigo vem em páginas", async () => {
    const { id } = await waiting();
    const { tenantId } = business;
    const now = Date.now();
    await adminDb.message.createMany({
      data: Array.from({ length: 60 }, (_, index) => ({
        tenantId,
        conversationId: id,
        direction: "inbound" as const,
        status: "received" as const,
        authorType: "customer" as const,
        body: `antiga ${index}`,
        createdAt: new Date(now - 3_600_000 + index * 1_000),
      })),
    });
    const latest = await open(id);
    expect(latest.messages).toHaveLength(50);
    const older = await open(id, { before: latest.messages[0].id });
    expect(older.messages).toHaveLength(12);
    expect(older.messages[0].text).toBe("antiga 0");
    expect(older.messages.at(-1).createdAt < latest.messages[0].createdAt).toBe(true);
  });
});

describe("assumir e responder", () => {
  it("assume: o robô se cala, e fica registrado quem assumiu", async () => {
    const chat = startChat(business, { startsAt: new Date() });
    await chat.say("agendar");
    const { id } = await chat.stored();
    expect((await asStaff(take, "POST", { params: { id } })).status).toBe(204);
    expect(await open(id)).toMatchObject({
      status: "human",
      assignedTo: { id: memberId, name: "Pessoa" },
    });
    expect(await chat.say("1")).toBe("");

    // Clicar de novo não é outra ação.
    await asStaff(take, "POST", { params: { id } });
    expect(await auditOf(id)).toMatchObject([
      {
        action: "taken",
        actorType: "user",
        actorId: memberId,
        before: { status: "automated", assignedToId: null },
        after: { status: "human", assignedToId: memberId },
      },
    ]);
  });

  it("o rascunho aprovado sem mudar sai como da IA, com quem aprovou", async () => {
    const { chat, id } = await waiting();
    const { status, body } = await send(id, DRAFT);
    expect(status).toBe(201);
    expect(await chat.receive()).toEqual([DRAFT]);
    const conversation = await open(id);
    expect(conversation).toMatchObject({ status: "human", draft: null });
    expect(messageOf(conversation, body.id)).toMatchObject({
      status: "sent",
      author: { type: "ai", member: { id: memberId } },
      text: DRAFT,
    });
    // O rascunho em si não vira uma segunda mensagem.
    expect(conversation.messages).toHaveLength(3);
  });

  it("editado, é de quem editou, e o rascunho é descartado", async () => {
    const { chat, id } = await waiting();
    const { body } = await send(id, "Oi! Pode me mandar o comprovante?");
    expect(await chat.receive()).toEqual(["Oi! Pode me mandar o comprovante?"]);
    expect(messageOf(await open(id), body.id)).toMatchObject({
      author: { type: "user", member: { id: memberId } },
    });
    expect(await adminDb.message.findMany({ where: { conversationId: id, body: DRAFT } })).toEqual([
      expect.objectContaining({ status: "discarded" }),
    ]);
  });

  it("clique duplo manda uma vez, e a mesma chave com outro texto é recusada", async () => {
    const { chat, id } = await waiting();
    const [first, second] = await Promise.all([
      send(id, "Já vou ver!", "chave-do-clique"),
      send(id, "Já vou ver!", "chave-do-clique"),
    ]);
    expect(first.body.id).toBe(second.body.id);
    expect(await chat.receive()).toEqual(["Já vou ver!"]);
    expect((await send(id, "Outra coisa", "chave-do-clique")).status).toBe(422);
  });

  it("as respostas saem na ordem em que foram escritas", async () => {
    const { chat, id } = await waiting();
    for (const text of ["um", "dois", "três"]) await send(id, text);
    expect(await chat.receive()).toEqual(["um", "dois", "três"]);
  });

  it("quem não viu a última mensagem não responde sem querer a ela", async () => {
    const { chat, id } = await waiting();
    const { lastReceivedId } = await open(id);
    await chat.say("melhor: pode cancelar tudo?");
    const answer = { text: "Pode sim!", lastReceivedId };
    const refused = await asStaff(reply, "POST", { params: { id }, body: answer });
    expect([refused.status, refused.body.error.code]).toEqual([409, "unseen_message"]);
    // Nem assumiu.
    expect(await open(id)).toMatchObject({ status: "waiting_human", assignedTo: null });
    expect(await chat.receive()).toEqual([]);
  });

  it("tentar de novo o que já saiu não manda outra, nem se o cliente escreveu no meio", async () => {
    const { chat, id } = await waiting();
    const first = await send(id, "Já vou ver!", "resposta-perdida");
    await chat.say("obrigada");
    const again = await send(id, "Já vou ver!", "resposta-perdida");
    expect([again.status, again.body]).toEqual([201, first.body]);
    expect(
      await adminDb.message.count({ where: { conversationId: id, body: "Já vou ver!" } }),
    ).toBe(1);
  });

  it("o rascunho some quando o cliente escreve de novo: ele não contava com isso", async () => {
    const { chat, id } = await waiting();
    expect((await open(id)).draft).toEqual(suggestion);
    // Antes mesmo de o worker ver a mensagem.
    await chat.write("deixa, já achei");
    expect((await open(id)).draft).toBeNull();
    await chat.receive();
    expect((await open(id)).draft).toBeNull();

    // Quem escreve a mesma coisa por conta própria não está aprovando nada.
    const { body } = await send(id, DRAFT);
    expect(messageOf(await open(id), body.id)).toMatchObject({ author: { type: "user" } });
  });

  it("passadas 24 horas da última mensagem do cliente, explica por que não manda", async () => {
    const { id } = await waiting();
    await adminDb.message.updateMany({
      where: { conversationId: id, direction: "inbound" },
      data: { createdAt: addMinutes(new Date(), -24 * 60 - 1) },
    });
    const { status, body } = await send(id, "Oi!");
    expect(status).toBe(409);
    expect(body.error).toMatchObject({ code: "reply_window_closed" });
    // Nem assumiu: nada aconteceu.
    const conversation = await open(id);
    expect(conversation).toMatchObject({ status: "waiting_human", draft: suggestion });
    expect(conversation.messages).toHaveLength(2);
  });

  it.each([
    ["vazia", "   "],
    ["maior que o WhatsApp aceita", "a".repeat(4_097)],
    ["com caractere de controle", "oi\u0007"],
  ])("mensagem %s é recusada", async (_, text) => {
    const { id } = await waiting();
    const { status, body } = await send(id, text);
    expect(status).toBe(422);
    expect(body.error.fields).toHaveProperty("text");
  });
});

describe("devolver e encerrar", () => {
  it("devolve ao robô, que recomeça do zero", async () => {
    const { chat, id } = await waiting();
    await send(id, "Resolvido!");
    await chat.receive();
    const { lastReceivedId } = await open(id);
    const answer = await asStaff(release, "POST", { params: { id }, body: { lastReceivedId } });
    expect(answer.status).toBe(204);
    expect(await open(id)).toMatchObject({ status: "automated", assignedTo: null, draft: null });
    expect((await auditOf(id)).at(-1)).toMatchObject({
      action: "returned_to_bot",
      actorType: "user",
      actorId: memberId,
    });
    expect(await chat.say("agendar")).toContain("Para que dia?");
  });

  it("o robô não responde de novo ao que a equipe já respondeu", async () => {
    // O worker estava parado: a mensagem chegou, e só uma pessoa a viu.
    const chat = startChat(business, { startsAt: new Date() });
    await chat.write("agendar");
    const { id } = await chat.stored();
    await send(id, "Oi! Já te ligo.");
    const { lastReceivedId } = await open(id);
    await asStaff(release, "POST", { params: { id }, body: { lastReceivedId } });
    expect(await chat.receive()).toEqual(["Oi! Já te ligo."]);
    expect(await chat.say("agendar")).toContain("Para que dia?");
  });

  it("devolver o que já é do robô não apaga o que o cliente está marcando", async () => {
    const chat = startChat(business, { startsAt: new Date() });
    await chat.say("agendar");
    const { id, state } = await chat.stored();
    const { lastReceivedId } = await open(id);
    await asStaff(release, "POST", { params: { id }, body: { lastReceivedId } });
    expect((await chat.stored()).state).toEqual(state);
    expect(await auditOf(id)).toEqual([]);
  });

  it.each([
    ["encerrar", close],
    ["devolver", release],
  ])("%s com uma mensagem que ninguém leu é recusado", async (_, route) => {
    const { chat, id } = await waiting();
    const { lastReceivedId } = await open(id);
    await chat.say("ah, e mais uma coisa!");
    const { status, body } = await asStaff(route, "POST", {
      params: { id },
      body: { lastReceivedId },
    });
    expect(status).toBe(409);
    expect(body.error.code).toBe("unseen_message");
    expect(await open(id)).toMatchObject({ status: "waiting_human" });
  });

  it("mensagem antiga que a Meta só entregou agora também precisa ser lida", async () => {
    const { chat, id } = await waiting();
    const { lastReceivedId, replyUntil } = await open(id);
    const now = new Date();
    const late = {
      externalId: `wamid.${randomUUID()}`,
      from: { phone: chat.phone, whatsappUserId: null },
      profileName: "Bia",
      sentAt: addMinutes(now, -2 * 24 * 60),
      quotedId: null,
      text: "estou com dor desde ontem",
    };
    await receiveMessage(business.channel, late, now);
    const { body } = await asStaff(close, "POST", { params: { id }, body: { lastReceivedId } });
    expect(body.error.code).toBe("unseen_message");
    // E ela não encurta o prazo para responder ao que veio depois.
    expect((await open(id)).replyUntil).toBe(replyUntil);
    expect((await send(id, "Vamos te encaixar hoje.")).status).toBe(201);
  });

  it("encerrada, não aceita mais nada, e o cliente que volta começa outra", async () => {
    const { chat, id } = await waiting();
    const { lastReceivedId } = await open(id);
    const body = { lastReceivedId };
    expect((await asStaff(close, "POST", { params: { id }, body })).status).toBe(204);
    expect(await open(id)).toMatchObject({ status: "closed", draft: null });

    const attempts = [
      await asStaff(take, "POST", { params: { id } }),
      await asStaff(release, "POST", { params: { id }, body }),
      await asStaff(close, "POST", { params: { id }, body }),
      await send(id, "Oi!"),
    ];
    expect(attempts.map(({ status, body: { error } }) => [status, error.code])).toEqual(
      attempts.map(() => [409, "conversation_closed"]),
    );

    await chat.say("voltei");
    const latest = await chat.stored();
    expect(latest.id).not.toBe(id);
    expect(latest.messages[0]).toMatchObject({ body: "voltei" });
  });
});

it("quem só atende não abre a caixa de entrada", async () => {
  const session = await signIn(business.tenantId, { role: "staff" });
  const { id } = await waiting();
  const params = { id };
  const seen = { lastReceivedId: null };
  const attempts = [
    await call(list, "GET", { cookie: session }),
    await call(read, "GET", { cookie: session, params }),
    await call(take, "POST", { cookie: session, params }),
    await call(release, "POST", { cookie: session, params, body: seen }),
    await call(close, "POST", { cookie: session, params, body: seen }),
    await call(reply, "POST", { cookie: session, params, body: { ...seen, text: "Oi" } }),
  ];
  expect(attempts.map(({ status }) => status)).toEqual(attempts.map(() => 403));
});

it("com a IA e o WhatsApp fora do ar, a equipe continua trabalhando", async () => {
  const chat = startChat(business, { startsAt: new Date() });
  await chat.write("quero marcar um horário");
  const { id } = await chat.stored();
  const broken = {
    resolveProvider: () => ({
      name: "fake" as const,
      send: () => Promise.reject(new Error("WhatsApp fora do ar")),
    }),
  };
  await chat.receive(broken);
  // A resposta do robô não saiu. A pessoa vê a conversa, assume e responde.
  expect((await open(id)).messages).toMatchObject([
    { direction: "inbound" },
    { direction: "outbound", status: "queued" },
  ]);
  expect((await send(id, "Oi, aqui é a Rita.")).status).toBe(201);
  await chat.receive(broken);
  // Ele volta, e as duas saem, na ordem.
  chat.wait(5);
  const received = await chat.receive();
  expect(received).toHaveLength(2);
  expect(received[1]).toBe("Oi, aqui é a Rita.");
});
