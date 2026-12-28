import { describe, expect, it } from "vitest";
import { replyToCustomer } from "@/server/modules/conversations/staff-actions";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { joinWaitlist } from "@/server/modules/scheduling/waitlist/join";
import { createHandlers } from "@/worker/handlers";
import { startChat } from "../support/conversation";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createMember,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { processEvents } from "../support/outbox";
import {
  allowed,
  at,
  bookFor,
  customerActor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
  storedEvents,
} from "../support/scheduling";
import { deliver } from "../support/webhook";
import { statusWebhook } from "../support/whatsapp";

// O que não é agendar: chamar a equipe, parar os avisos e responder ao que o negócio mandou.

const CALLING_TEAM = "Vou chamar alguém da equipe para continuar por aqui.";

const auditOf = (tenantId: string, action: string) =>
  adminDb.auditLog.findMany({ where: { tenantId, action }, orderBy: { id: "asc" } });

const setStatus = (id: string, status: "human" | "waiting_human" | "closed") =>
  adminDb.conversation.update({ where: { id }, data: { status } });

describe("passar para a equipe", () => {
  it("a pedido: avisa, para de responder e volta com MENU", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const chat = startChat(business);
    await chat.say("oi");
    expect(await chat.say("quero falar com um atendente")).toBe(
      `${CALLING_TEAM}\n\nPara voltar ao atendimento automático, responda MENU.`,
    );
    const { id } = await chat.stored();
    expect(await chat.stored()).toMatchObject({ status: "waiting_human", state: {} });
    expect(await auditOf(tenantId, "handed_over")).toMatchObject([
      { entityType: "conversation", entityId: id, after: { reason: "requested" } },
    ]);

    // Agora é com a equipe: nem um número do menu mexe com o robô.
    for (const text of ["1", "sim", "agendar", "alguém aí?"]) expect(await chat.say(text)).toBe("");
    expect(await adminDb.message.count({ where: { tenantId, handledAt: null } })).toBe(
      // Só as que o robô mandou: as do cliente já foram vistas.
      await adminDb.message.count({ where: { tenantId, direction: "outbound" } }),
    );

    expect(await chat.say("menu")).toContain("Como posso ajudar?\n\n1. Agendar");
    expect(await chat.stored()).toMatchObject({ status: "automated" });
    expect(await auditOf(tenantId, "returned_to_bot")).toHaveLength(1);
    expect(await chat.say("1")).toContain("Para que dia?");
  });

  it("depois que alguém da equipe assumiu, nem MENU traz o robô de volta", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("atendente");
    await setStatus((await chat.stored()).id, "human");
    expect(await chat.say("menu")).toBe("");
    expect(await chat.stored()).toMatchObject({ status: "human" });
  });

  it("conversa encerrada: quem escreve de novo começa outra, do zero", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("atendente");
    const { id } = await chat.stored();
    await setStatus(id, "closed");
    expect(await chat.say("oi")).toContain("Olá! Aqui é o atendimento automático");
    const latest = await chat.stored();
    expect(latest.id).not.toBe(id);
    expect(latest.status).toBe("automated");
  });

  it("duas mensagens seguidas sem entender: chama a equipe", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const chat = startChat(business);
    await chat.say("oi");
    expect(await chat.say("xpto")).toContain("Desculpe, não entendi.");
    expect(await chat.stored()).toMatchObject({ consecutiveMisses: 1, status: "automated" });
    // Entender uma zera a conta.
    await chat.say("agendar");
    expect(await chat.stored()).toMatchObject({ consecutiveMisses: 0 });

    expect(await chat.say("xpto")).toContain("Desculpe, não entendi.\n\nPara que dia?");
    expect(await chat.say("blá")).toContain(CALLING_TEAM);
    expect(await chat.stored()).toMatchObject({ status: "waiting_human", consecutiveMisses: 0 });
    expect(await auditOf(tenantId, "handed_over")).toMatchObject([
      { after: { reason: "not_understood" } },
    ]);
  });

  it.each([
    ["fui cobrado duas vezes", "financeiro"],
    ["quero reclamar do corte", "reclamacoes"],
    ["estou com uma alergia depois do atendimento", "suporte"],
  ])("assunto sensível vai direto para a equipe: %s", async (text, category) => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    expect(await chat.say(text)).toContain(CALLING_TEAM);
    expect(await chat.stored()).toMatchObject({
      status: "waiting_human",
      priority: "alta",
      category,
    });
  });

  it("áudio e foto: pede texto e, se insistir, chama a equipe", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("oi");
    expect(await chat.say("[áudio]")).toContain("Não consigo ler áudio, imagem");
    expect(await chat.say("[áudio]")).toContain(CALLING_TEAM);

    // A legenda de uma foto é texto como outro qualquer.
    const other = startChat(business);
    expect(await other.say("[imagem] quero agendar")).toContain("Para que dia?");
  });

  it("um robô do outro lado não vira uma conversa sem fim", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const chat = startChat(business);
    await chat.say("oi");
    const { id: conversationId } = await chat.stored();
    await adminDb.message.createMany({
      data: Array.from({ length: 30 }, () => ({
        tenantId,
        conversationId,
        direction: "outbound" as const,
        status: "sent" as const,
        authorType: "system" as const,
        body: "resposta",
        createdAt: chat.now(),
      })),
    });
    // Sem oferecer o MENU: por uma hora, ele também não teria resposta.
    expect(await chat.say("agendar")).toBe(CALLING_TEAM);
    expect(await chat.say("agendar")).toBe("");
    expect(await auditOf(tenantId, "handed_over")).toMatchObject([
      { after: { reason: "too_many_replies" } },
    ]);

    // Nem as palavras que o robô atende com a equipe na conversa rendem mais respostas.
    for (const text of ["menu", "parar"]) expect(await chat.say(text)).toBe("");
    expect(await auditOf(tenantId, "opted_out")).toHaveLength(1);
    chat.wait(61);
    expect(await chat.say("menu")).toContain("Como posso ajudar?");
  });

  it("textos do negócio no lugar dos nossos", async () => {
    const business = await createOpenBusiness();
    await adminDb.aiSettings.update({
      where: { tenantId: business.tenantId },
      data: {
        greetingMessage: "E aí! Aqui é a Lara.",
        fallbackMessage: "Não peguei essa.",
        handoffMessage: "Já chamo o pessoal.",
      },
    });
    const chat = startChat(business);
    expect(await chat.say("oi")).toMatch(/^E aí! Aqui é a Lara\.\n\nComo posso ajudar\?/);
    expect(await chat.say("xpto")).toMatch(/^Não peguei essa\./);
    expect(await chat.say("xpto")).toMatch(/^Já chamo o pessoal\.\n\nPara voltar/);
  });

  it("assunto que o negócio não quer automatizar vai para a equipe", async () => {
    const business = await createOpenBusiness();
    await adminDb.aiSettings.update({
      where: { tenantId: business.tenantId },
      data: { automatedCategories: ["agendamento"] },
    });
    await bookFor(business);
    const chat = startChat(business, { phone: business.customer.phone });
    expect(await chat.say("cancelar")).toContain(CALLING_TEAM);
    expect(await chat.stored()).toMatchObject({
      status: "waiting_human",
      category: "cancelamentos",
    });
    expect(await storedAppointments(business.tenantId)).toMatchObject([{ status: "confirmed" }]);
  });

  it("a resposta não pôde ser entregue: a equipe fica sabendo", async () => {
    const business = await createOpenBusiness();
    const { tenantId, channel } = business;
    const chat = startChat(business);
    await chat.write("oi");
    await adminDb.messagingChannel.update({ where: { id: channel.id }, data: { active: false } });
    await chat.receive();
    // Com o canal desligado não há por onde mandar, e a mensagem fica marcada.
    const { status, messages } = await chat.stored();
    expect(status).toBe("waiting_human");
    expect(messages.at(-1)).toMatchObject({ status: "failed", errorCode: "channel_off" });
    expect(await storedEvents(tenantId, "message.queued")).toMatchObject([{ status: "done" }]);
    expect(await auditOf(tenantId, "handed_over")).toMatchObject([
      { after: { reason: "delivery_failed" } },
    ]);
  });

  it("nem se a Meta a recusar depois de aceita", async () => {
    const business = await createOpenBusiness();
    const { tenantId, channel } = business;
    const chat = startChat(business);
    await chat.say("oi");
    const { id } = (await chat.stored()).messages.at(-1) ?? {};
    const failed = { id: "wamid.1", status: "failed", key: id, code: 131047 };
    // Repetido, como a Meta faz.
    for (let time = 0; time < 2; time += 1) {
      await deliver(statusWebhook(channel.externalId, failed));
      await chat.receive();
    }
    const { status, messages } = await chat.stored();
    expect(status).toBe("waiting_human");
    expect(messages.at(-1)).toMatchObject({ status: "failed", errorCode: "meta_131047" });
    expect(await auditOf(tenantId, "handed_over")).toMatchObject([
      { after: { reason: "delivery_failed" } },
    ]);
  });

  it("o robô falhou em todas as tentativas: a conversa vai para a equipe", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const chat = startChat(business);
    await chat.write("agendar");
    const broken = { ...createHandlers(null) };
    broken["conversation.received"] = {
      ...broken["conversation.received"],
      work: () => Promise.reject(new Error("defeito")),
    };
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      expect(await chat.stored()).toMatchObject({ status: "automated" });
      expect(await chat.receive({ handlers: broken })).toEqual([]);
      chat.wait(11);
    }
    // Nada do que ela escreveu se perde: fica à vista de quem assumir.
    expect(await chat.stored()).toMatchObject({
      status: "waiting_human",
      messages: [{ body: "agendar" }],
    });
    expect(await storedEvents(tenantId, "conversation.received")).toMatchObject([
      { status: "dead", attempts: 12, lastError: "Error" },
    ]);
    expect(await auditOf(tenantId, "handed_over")).toMatchObject([
      { after: { reason: "turn_failed" } },
    ]);
  });

  it("negócio suspenso não responde, e nada se perde do que o cliente escreveu", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const chat = startChat(business);
    await chat.write("agendar");
    await adminDb.tenant.update({ where: { id: tenantId }, data: { status: "suspended" } });
    expect(await chat.receive()).toEqual([]);
    expect((await chat.stored()).messages).toMatchObject([{ body: "agendar" }]);
  });
});

describe("o que dá para saber sem IA", () => {
  it("preços e horário de funcionamento", async () => {
    const business = await createOpenBusiness();
    await adminDb.businessClosure.create({
      data: {
        tenantId: business.tenantId,
        date: new Date("2027-03-09"),
        kind: "holiday",
        name: "Feriado",
      },
    });
    await adminDb.businessHour.deleteMany({
      where: { tenantId: business.tenantId, weekday: 0 },
    });
    const chat = startChat(business);
    await chat.say("oi");
    expect(await chat.say("quanto custa?")).toBe(
      "Nossos preços:\nCorte: R$ 50,00, 30 min\n\nComo posso ajudar?\n\n1. Agendar\n2. Remarcar\n3. Cancelar\n4. Falar com atendente",
    );
    const hours = await chat.say("qual o horário de funcionamento?");
    expect(hours).toContain("Nosso horário de atendimento:\nsegunda-feira: 09:00 às 18:00\n");
    expect(hours).toContain("sábado: 09:00 às 18:00\nFechado em terça-feira, 09/03\n");
    expect(hours).not.toContain("domingo");
  });

  it("uma pergunta no meio não perde o que estava em aberto", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("agendar", "quinta às 15h");
    const reply = await chat.say("quanto custa?");
    expect(reply).toMatch(/^Nossos preços:/);
    expect(reply).toContain("Corte com Rita, quinta-feira, 04/03, às 15:00, R$ 50,00.");
    await chat.say("sim");
    expect(await storedAppointments(business.tenantId)).toHaveLength(1);
  });

  it("agradecer não pede resposta", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("agendar", "quinta às 15h");
    await chat.say("sim");
    for (const text of ["obrigada!", "👍", "valeu, até lá"]) expect(await chat.say(text)).toBe("");
  });
});

describe("parar de receber avisos", () => {
  it("PARAR vale na hora, sai da lista de espera, e RECEBER desfaz", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer, service } = business;
    await bookFor(business);
    await adminDb.waitlistEntry.create({
      data: {
        tenantId,
        customerId: customer.id,
        serviceId: service.id,
        earliestAt: at("09:00"),
        latestAt: at("18:00"),
      },
    });
    const chat = startChat(business, { phone: customer.phone });
    expect(await chat.say("PARAR")).toBe(
      "Pronto: você não vai mais receber lembretes nem avisos de vaga. Por isso, também saiu da lista de espera. Para voltar a receber, responda RECEBER.",
    );
    const stored = () => adminDb.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect((await stored()).optedOutAt).not.toBeNull();
    expect(await adminDb.waitlistEntry.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
      status: "cancelled",
    });
    // O lembrete de 24 h venceria aqui. Ela pediu para não receber.
    expect(await processEvents(tenantId, addMinutes(at("10:00"), -24 * 60))).toEqual([]);
    expect(
      await adminDb.reminder.findMany({ where: { tenantId, status: "skipped" } }),
    ).toHaveLength(1);

    expect(await chat.say("receber")).toBe("Pronto: você voltou a receber lembretes e avisos.");
    expect((await stored()).optedOutAt).toBeNull();
    expect(await auditOf(tenantId, "opted_out")).toMatchObject([
      { actorType: "customer", actorId: customer.id, entityType: "customer" },
    ]);
    expect(await auditOf(tenantId, "opted_in")).toHaveLength(1);
  });

  it("vale também com a equipe cuidando, e não apaga o que estava em aberto", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("agendar", "quinta às 15h");
    expect(await chat.say("parar")).toContain("você não vai mais receber lembretes");
    // Quem escreve continua sendo atendido. Mas o "sim" precisa ser ao resumo, e não a isto.
    expect(await chat.say("sim")).toContain("Nada mudou ainda.");
    expect(await chat.say("sim")).toContain("Marcado:");

    await chat.say("atendente");
    expect(await chat.say("receber")).toContain("você voltou a receber");
    expect(await chat.stored()).toMatchObject({ status: "waiting_human" });
  });

  it.each([
    [
      "a equipe encerrou a conversa",
      ({ tenantId }: OpenBusinessFixture) =>
        adminDb.conversation.updateMany({ where: { tenantId }, data: { status: "closed" } }),
    ],
    [
      "o negócio foi suspenso",
      ({ tenantId }: OpenBusinessFixture) =>
        adminDb.tenant.update({ where: { id: tenantId }, data: { status: "suspended" } }),
    ],
  ])("vale mesmo que, antes de o robô ler, %s", async (_, interfere) => {
    const business = await createOpenBusiness();
    const chat = startChat(business, { phone: business.customer.phone });
    await chat.write("parar");
    await interfere(business);
    expect(await chat.receive()).toEqual([]);
    expect(await auditOf(business.tenantId, "opted_out")).toMatchObject([
      { entityId: business.customer.id },
    ]);
  });

  it("pedir duas vezes não repete a auditoria", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("parar");
    expect(await chat.say("parar")).toContain("você não vai mais receber lembretes");
    expect(await auditOf(business.tenantId, "opted_out")).toHaveLength(1);
  });
});

describe("responder ao lembrete", () => {
  const QUESTION = "Podemos contar com você?";

  /** Alguém com horário amanhã que acaba de receber o lembrete que pede confirmação. */
  async function reminded() {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    await bookFor(business);
    const chat = startChat(business, {
      phone: customer.phone,
      startsAt: addMinutes(at("10:00"), -24 * 60),
    });
    await processEvents(tenantId, chat.now());
    return { ...business, business, chat };
  }

  it("sim confirma a presença", async () => {
    const { tenantId, customer, chat } = await reminded();
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "pending_confirmation" }]);
    expect(await chat.say("sim")).toBe(
      "Presença confirmada: Corte com Rita, quinta-feira, 04/03, às 10:00. Até lá!",
    );
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "confirmed" }]);
    expect(await auditOf(tenantId, "attendance_confirmed")).toMatchObject([
      { actorType: "customer", actorId: customer.id },
    ]);
  });

  it("não: oferece remarcar ou cancelar, e nada muda sozinho", async () => {
    const { tenantId, chat } = await reminded();
    expect(await chat.say("não vou poder ir")).toBe(
      "Tudo bem. O que você prefere?\n\n1. Remarcar\n2. Cancelar\n3. Falar com atendente",
    );
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "pending_confirmation" }]);
    expect(await chat.say("2")).toContain("Cancelar Corte com Rita, quinta-feira, 04/03");
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "cancelled" }]);
  });

  it("ok não confirma: pergunta de novo", async () => {
    const { tenantId, chat } = await reminded();
    expect(await chat.say("ok")).toContain(`Ainda falta a sua confirmação.\n\n${QUESTION}`);
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "pending_confirmation" }]);
    await chat.say("vou sim");
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "confirmed" }]);
  });

  it("vale mesmo com a equipe cuidando da conversa", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    await bookFor(business);
    const chat = startChat(business, { phone: customer.phone });
    await chat.say("atendente");
    chat.wait((at("10:00").getTime() - chat.now().getTime()) / 60_000 - 24 * 60);
    await processEvents(tenantId, chat.now());
    expect(await chat.say("sim")).toContain("Presença confirmada");
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "confirmed" }]);
    expect(await chat.stored()).toMatchObject({ status: "waiting_human" });
  });

  it("saiu com a equipe na conversa, e a atendente falou depois: o sim é para ela", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    await bookFor(business);
    const chat = startChat(business, {
      phone: customer.phone,
      startsAt: addMinutes(at("10:00"), -24 * 60 - 5),
    });
    await chat.say("atendente");
    chat.wait(6);
    await processEvents(tenantId, chat.now());
    const { id: conversationId, state, messages } = await chat.stored();
    expect(state).toMatchObject({ pending: { kind: "attendance" } });

    const { membership } = await createMember(tenantId);
    const lastReceivedId =
      messages.findLast(({ direction }) => direction === "inbound")?.id ?? null;
    const target = { tenantId, conversationId, lastReceivedId, actor: staffActor(membership.id) };
    const text = "Vai querer a hidratação também?";
    await replyToCustomer({ ...target, text }, newRequest(), chat.now());
    expect(await chat.receive()).toEqual([text]);
    expect(await chat.say("sim")).toBe("");
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "pending_confirmation" }]);
  });

  it("chegou no meio de um agendamento: confirma, e o agendamento continua", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    await bookFor(business);
    const dayBefore = addMinutes(at("10:00"), -24 * 60);
    const chat = startChat(business, {
      phone: customer.phone,
      startsAt: addMinutes(dayBefore, -5),
    });
    expect(await chat.say("agendar", "dia 10/03 às 11h")).toContain("Posso marcar?");
    chat.wait(6);
    await processEvents(tenantId, chat.now());

    // A última pergunta que ela viu foi a do lembrete: é a ela que o sim responde.
    const reply = await chat.say("sim");
    expect(reply).toContain("Presença confirmada: Corte com Rita, quinta-feira, 04/03, às 10:00.");
    expect(reply).toContain("Corte com Rita, quarta-feira, 10/03, às 11:00, R$ 50,00.");
    expect(await storedAppointments(tenantId)).toHaveLength(1);
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([
      { startsAt: at("10:00"), status: "confirmed" },
      { startsAt: at("11:00", "2027-03-10") },
    ]);
  });
});

describe("responder à vaga da lista de espera", () => {
  /** A Bia espera por uma vaga na quinta, e um horário acaba de abrir. */
  async function offered() {
    const business = await createOpenBusiness();
    const { tenantId, service, customer } = business;
    const others: string[] = [];
    // A quinta inteira ocupada, por gente diferente.
    for (let minute = 9 * 60; minute < 18 * 60; minute += 30) {
      const { id } = await createCustomer(tenantId);
      const startsAt = addMinutes(at("00:00"), minute);
      others.push((await bookFor(business, { startsAt, customer: { id } })).id);
    }
    await joinWaitlist(
      {
        tenantId,
        actor: customerActor(customer.id),
        customer: { id: customer.id },
        serviceId: service.id,
        professionalId: null,
        from: at("09:00"),
        until: at("18:00"),
      },
      newRequest(),
      NOW,
    );
    const free = async (index: number) => {
      const appointmentId = others[index] ?? "";
      const byStaff = { actor: staffActor(), authorize: allowed };
      await cancelAppointment({ tenantId, appointmentId, ...byStaff }, NOW);
    };
    await free(2);
    const chat = startChat(business, { phone: customer.phone });
    await processEvents(tenantId, chat.now());
    return { ...business, business, chat, free };
  }
  const offersOf = ({ tenantId }: OpenBusinessFixture) =>
    adminDb.waitlistOffer.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });

  it("sim fica com o horário", async () => {
    const { tenantId, business, customer, chat } = await offered();
    expect(await chat.say("quero sim")).toBe(
      "O horário é seu: Corte com Rita, quinta-feira, 04/03, às 10:00, R$ 50,00.",
    );
    expect(await offersOf(business)).toMatchObject([{ status: "accepted" }]);
    expect((await storedAppointments(tenantId)).at(-1)).toMatchObject({
      customerId: customer.id,
      startsAt: at("10:00"),
      source: "whatsapp",
      status: "confirmed",
    });
  });

  it("sim e parar de uma vez: fica com o horário e não recebe mais avisos", async () => {
    const { business, customer, chat } = await offered();
    const reply = await chat.say("sim", "parar");
    expect(reply).toContain("O horário é seu: Corte com Rita, quinta-feira, 04/03, às 10:00");
    expect(reply).toContain("você não vai mais receber lembretes");
    expect(await offersOf(business)).toMatchObject([{ status: "accepted" }]);
    const { optedOutAt } = await adminDb.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(optedOutAt).not.toBeNull();
  });

  it("não e parar de uma vez: sai da lista, sem ler que continua nela", async () => {
    const { tenantId, business, chat } = await offered();
    expect(await chat.say("não", "parar")).toBe(
      "Pronto: você não vai mais receber lembretes nem avisos de vaga. Por isso, também saiu da lista de espera. Para voltar a receber, responda RECEBER.",
    );
    expect(await offersOf(business)).toMatchObject([{ status: "declined" }]);
    expect(await adminDb.waitlistEntry.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
      status: "cancelled",
    });
  });

  it("sim e parar, mas alguém marcou antes: também não lê que continua na lista", async () => {
    const { tenantId, business, chat } = await offered();
    const { id } = await createCustomer(tenantId);
    await bookFor(business, { startsAt: at("10:00"), customer: { id } });
    const reply = await chat.say("sim", "parar");
    expect(reply).toContain("também saiu da lista de espera");
    expect(reply).toContain("Esse horário acabou de ser ocupado.");
    expect(reply).not.toContain("continua na lista");
  });

  it("duas vagas no ar: quem responde a uma ainda é perguntado da outra", async () => {
    const { tenantId, business, customer, professional, chat, free } = await offered();
    const { id: serviceId } = await adminDb.service.create({
      data: { tenantId, name: "Barba", durationMinutes: 30, priceCents: 40_00 },
    });
    await adminDb.professionalService.create({
      data: { tenantId, professionalId: professional.id, serviceId },
    });
    const wish = { serviceId, earliestAt: at("11:00"), latestAt: at("18:00") };
    await adminDb.waitlistEntry.create({ data: { tenantId, customerId: customer.id, ...wish } });
    await free(6);
    chat.wait(1);
    await processEvents(tenantId, chat.now());

    const reply = await chat.say("não");
    expect(reply).toContain("Tudo bem. Você continua na lista de espera.");
    expect(reply).toContain("Abriu um horário: Corte com Rita, quinta-feira, 04/03, às 10:00");
    expect(await chat.say("sim")).toContain("O horário é seu: Corte com Rita");
    expect(await offersOf(business)).toMatchObject([
      { status: "accepted" },
      { status: "declined" },
    ]);
  });

  it("não: continua na lista", async () => {
    const { tenantId, business, chat } = await offered();
    expect(await chat.say("não")).toBe("Tudo bem. Você continua na lista de espera.");
    expect(await offersOf(business)).toMatchObject([{ status: "declined" }]);
    expect(await adminDb.waitlistEntry.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
      status: "waiting",
    });
  });

  it("alguém marcou antes do sim: explica, e a pessoa continua esperando", async () => {
    const { tenantId, business, customer, chat } = await offered();
    const { id } = await createCustomer(tenantId);
    await bookFor(business, { startsAt: at("10:00"), customer: { id } });
    expect(await chat.say("sim")).toContain(
      "Esse horário acabou de ser ocupado. Você continua na lista de espera.",
    );
    expect(await adminDb.appointment.count({ where: { customerId: customer.id } })).toBe(0);
    expect(await adminDb.waitlistEntry.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
      status: "waiting",
    });
  });

  it("o preço mudou: conta o novo e pergunta outra vez", async () => {
    const { tenantId, service, customer, chat } = await offered();
    await adminDb.service.update({ where: { id: service.id }, data: { priceCents: 80_00 } });
    const reply = await chat.say("sim");
    expect(reply).toContain("R$ 80,00. Quer ficar com ele?");
    expect(await adminDb.appointment.count({ where: { customerId: customer.id } })).toBe(0);
    await chat.say("sim");
    expect((await storedAppointments(tenantId)).at(-1)).toMatchObject({ priceCents: 80_00 });
  });

  it("respondeu tarde demais: a vaga já não é dela", async () => {
    const { customer, chat } = await offered();
    chat.wait(24 * 60);
    expect(await chat.say("sim")).toContain("Esta oferta já foi respondida ou passou do prazo.");
    expect(await adminDb.appointment.count({ where: { customerId: customer.id } })).toBe(0);
  });
});
