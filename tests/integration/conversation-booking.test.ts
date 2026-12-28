import { subSeconds } from "date-fns";
import { describe, expect, it } from "vitest";
import { receiveMessage } from "@/server/modules/conversations/receive";
import { takeConversation } from "@/server/modules/conversations/staff-actions";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { createHandlers } from "@/worker/handlers";
import { startChat } from "../support/conversation";
import {
  adminDb,
  createCustomer,
  createMember,
  createOpenBusiness,
  openAt,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { untilQueuedFor } from "../support/locks";
import { recordingProvider } from "../support/outbox";
import { allowed, at, bookFor, staffActor, storedAppointments } from "../support/scheduling";

// Sem IA nenhuma: tudo aqui se resolve por palavra-chave, número de lista e SIM ou NÃO.

const SUMMARY =
  "Corte com Rita, quinta-feira, 04/03, às 15:30, R$ 50,00.\nPosso marcar? Responda SIM ou NÃO.";

/** Um negócio e alguém que já recebeu o resumo de quinta às 15:30. */
async function atTheSummary(options?: Parameters<typeof createOpenBusiness>[0]) {
  const business = await createOpenBusiness(options);
  const chat = startChat(business);
  expect(await chat.say("quero marcar", "dia 04/03 às 15:30")).toContain(SUMMARY);
  return { ...business, business, chat };
}

const otherCustomerTakes = async (business: OpenBusinessFixture, startsAt: Date) => {
  const { id } = await createCustomer(business.tenantId);
  return bookFor(business, { startsAt, customer: { id } });
};

/** Um provedor que deixa acontecer outra coisa antes de entregar a primeira mensagem. */
function whileSending(meanwhile: () => Promise<unknown>) {
  const { sent, resolveProvider } = recordingProvider();
  const provider = resolveProvider();
  const send: typeof provider.send = async (...args) => {
    if (sent.length === 0) await meanwhile();
    return provider.send(...args);
  };
  return { sent, resolveProvider: () => ({ ...provider, send }) };
}

describe("agendar pelo menu", () => {
  it("do primeiro oi à confirmação, e nada é gravado antes do sim", async () => {
    const business = await createOpenBusiness();
    const { tenantId, service, professional } = business;
    const chat = startChat(business);

    expect(await chat.say("Oi, bom dia!")).toBe(
      [
        "Olá! Aqui é o atendimento automático de Negócio de teste. Meu nome é Assistente.",
        "Como posso ajudar?",
        "1. Agendar\n2. Remarcar\n3. Cancelar\n4. Falar com atendente",
      ].join("\n\n"),
    );
    expect(await chat.say("1")).toBe(
      [
        "Para que dia?",
        [
          "1. segunda-feira, 01/03",
          "2. terça-feira, 02/03",
          "3. quarta-feira, 03/03",
          "4. quinta-feira, 04/03",
          "5. sexta-feira, 05/03",
          "6. sábado, 06/03",
          "7. domingo, 07/03",
        ].join("\n"),
        "Ou escreva outro dia, como 22/03.",
      ].join("\n\n"),
    );
    expect(await chat.say("4")).toBe(
      [
        "Horários livres em quinta-feira, 04/03:",
        "1. 09:00\n2. 10:15\n3. 11:30\n4. 12:45\n5. 13:45\n6. 15:00\n7. 16:15\n8. 17:30",
        "Ou escreva outro horário, como 15:30.",
      ].join("\n\n"),
    );
    expect(await chat.say("15h30")).toBe(SUMMARY);
    expect(await storedAppointments(tenantId)).toEqual([]);

    expect(await chat.say("Sim!")).toBe(
      "Marcado: Corte com Rita, quinta-feira, 04/03, às 15:30, R$ 50,00. Se precisar mudar, é só escrever por aqui.",
    );
    const customer = await adminDb.customer.findFirstOrThrow({
      where: { tenantId, phone: chat.phone },
    });
    expect(await storedAppointments(tenantId)).toMatchObject([
      {
        customerId: customer.id,
        serviceId: service.id,
        professionalId: professional.id,
        startsAt: at("15:30"),
        status: "confirmed",
        source: "whatsapp",
        priceCents: 50_00,
      },
    ]);
    const { status, state, consecutiveMisses } = await chat.stored();
    expect({ status, state, consecutiveMisses }).toEqual({
      status: "automated",
      state: {},
      consecutiveMisses: 0,
    });
  });

  it("pergunta o serviço e o profissional quando há mais de um", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const { tenantId } = business;
    const beard = await adminDb.service.create({
      data: { tenantId, name: "Barba", durationMinutes: 15, priceCents: 30_00 },
    });
    await adminDb.professionalService.create({
      data: { tenantId, serviceId: beard.id, professionalId: business.professional.id },
    });
    const chat = startChat(business);

    expect(await chat.say("agendar")).toContain(
      "Qual serviço você quer?\n\n1. Barba: R$ 30,00, 15 min\n2. Corte: R$ 50,00, 30 min",
    );
    expect(await chat.say("2")).toBe(
      "Com quem você prefere?\n\n1. Tanto faz\n2. Profissional 2\n3. Rita",
    );
    expect(await chat.say("com a Rita")).toContain("Para que dia?");
    // Pelo nome, e tudo de uma vez.
    expect(await chat.say("menu")).toContain("1. Agendar");
    expect(await chat.say("marcar")).toContain("Qual serviço você quer?");
    expect(await chat.say("barba, quinta às 11h")).toContain(
      "Barba com Rita, quinta-feira, 04/03, às 11:00, R$ 30,00.",
    );
    expect(await storedAppointments(tenantId)).toEqual([]);
  });

  it("tanto faz quem atende: o resumo diz quem é, e é com essa pessoa que marca", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const [, second] = business.team;
    await bookFor(business, {
      startsAt: at("10:00"),
      professionalId: business.professional.id,
    });
    const chat = startChat(business);
    await chat.say("agendar");
    await chat.say("tanto faz");
    expect(await chat.say("quinta às 10h")).toContain("Corte com Profissional 2, quinta-feira");
    await chat.say("sim");
    expect((await storedAppointments(business.tenantId)).at(-1)).toMatchObject({
      professionalId: second?.id,
      source: "whatsapp",
    });
  });

  it("horário ocupado, dia cheio e dia que não existe: oferece o que há", async () => {
    const business = await createOpenBusiness();
    await otherCustomerTakes(business, at("15:30"));
    const chat = startChat(business);
    await chat.say("agendar");
    const reply = await chat.say("quinta às 15:30");
    expect(reply).toContain("Não há horário livre em quinta-feira, 04/03, às 15:30.");
    expect(reply).toContain("3. quinta-feira, 04/03, às 15:00\n4. quinta-feira, 04/03, às 16:00");
    // Escolher da lista leva ao resumo, com aquele horário.
    expect(await chat.say("4")).toContain("quinta-feira, 04/03, às 16:00, R$ 50,00.");

    await adminDb.businessClosure.create({
      data: {
        tenantId: business.tenantId,
        date: new Date("2027-03-05"),
        kind: "holiday",
        name: "Feriado",
      },
    });
    const other = startChat(business);
    await other.say("agendar");
    const closed = await other.say("sexta");
    expect(closed).toContain("Não há horário livre em sexta-feira, 05/03. Para que dia?");
    expect(closed).toContain("4. quinta-feira, 04/03\n5. sábado, 06/03");

    // Já passou: 28/02 só volta no ano que vem, longe demais para marcar.
    expect(await other.say("28/02")).toContain("Não há horário livre em");
  });

  it("sem horário nenhum nos próximos dias, continua dando para pedir outro dia", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    await adminDb.businessHour.deleteMany({ where: { tenantId } });
    const chat = startChat(business);
    expect(await chat.say("agendar")).toContain(
      "Não encontrei horário nos próximos 14 dias. Escreva outro dia, como 22/03, ou responda ATENDENTE para falar com a equipe.",
    );
  });

  it.each([
    ["1h15", "01:15"],
    // Está livre, mas não coube na lista.
    ["às 2h15", "02:15"],
    ["2 da madrugada", "02:00"],
  ])("negócio que atende de madrugada: %s é o que está escrito", async (typed, time) => {
    const business = await createOpenBusiness();
    await openAt(business, [0, 3], [22, 24]);
    const chat = startChat(business);
    expect(await chat.say("agendar", "dia 04/03")).toContain("\n3. 01:15\n");
    expect(await chat.say(typed)).toContain(`Corte com Rita, quinta-feira, 04/03, às ${time}`);
  });

  it.each([
    ["dia 04/03 às 7", "19:00"],
    ["quinta 8h30", "20:30"],
    ["quinta às 10", "10:00"],
  ])("sem lista na tela, vale quando o negócio abre: %s", async (typed, time) => {
    const business = await createOpenBusiness();
    await openAt(business, [9, 21]);
    const chat = startChat(business);
    expect(await chat.say("agendar", typed)).toContain(
      `Corte com Rita, quinta-feira, 04/03, às ${time}`,
    );
  });

  it("negócio sem serviço cadastrado: só resta chamar a equipe", async () => {
    const business = await createOpenBusiness({ service: { active: false } });
    const chat = startChat(business);
    expect(await chat.say("agendar")).toContain(
      "No momento não há nada para marcar por aqui.\n\n1. Falar com atendente",
    );
    await chat.say("1");
    expect(await chat.stored()).toMatchObject({ status: "waiting_human" });
  });
});

describe("o sim que autoriza a gravar", () => {
  it.each(["ok", "beleza", "👍", "pode ser", "sim, mas às 16h?", "não sei", "talvez"])(
    "%s não marca nada",
    async (text) => {
      const { tenantId, chat } = await atTheSummary();
      const reply = await chat.say(text);
      expect(reply).not.toContain("Marcado");
      expect(await storedAppointments(tenantId)).toEqual([]);
    },
  );

  it("quem responde ok é avisado de que falta confirmar", async () => {
    const { chat } = await atTheSummary();
    expect(await chat.say("ok, obrigada")).toBe(`Ainda falta a sua confirmação.\n\n${SUMMARY}`);
    expect(await chat.say("sim")).toContain("Marcado:");
  });

  it("não: nada é marcado, e dá para escolher outro horário", async () => {
    const { tenantId, chat } = await atTheSummary();
    expect(await chat.say("não")).toBe(
      "Tudo bem, nada foi marcado. O que você prefere?\n\n1. Outro horário no mesmo dia\n2. Outro dia\n3. Falar com atendente",
    );
    expect(await chat.say("1")).toContain("Horários livres em quinta-feira, 04/03:");
    expect(await chat.say("16h")).toContain("às 16:00, R$ 50,00.");
    expect(await storedAppointments(tenantId)).toEqual([]);
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([{ startsAt: at("16:00") }]);
  });

  it.each([
    ["Outro horário no mesmo dia", "Horários livres em quinta-feira, 04/03:"],
    ["quero outro horario, por favor", "Horários livres em quinta-feira, 04/03:"],
    ["outro dia", "Para que dia?"],
    ["prefiro outra data", "Para que dia?"],
    // Já diz o que quer: nada do que tinha escolhido se perde.
    ["às 16h", "Corte com Rita, quinta-feira, 04/03, às 16:00"],
    ["sexta às 10h", "Corte com Rita, sexta-feira, 05/03, às 10:00"],
    ["sexta", "Horários livres em sexta-feira, 05/03:"],
  ])("não, e em vez do número escreve %s: continua o mesmo pedido", async (text, reply) => {
    const { chat } = await atTheSummary();
    await chat.say("não");
    expect(await chat.say(text)).toContain(reply);
  });

  it("não, e escreve outro nome: troca só quem atende", async () => {
    const chat = startChat(await createOpenBusiness({ professionals: 2 }));
    await chat.say("agendar");
    await chat.say("com a Rita");
    expect(await chat.say("quinta às 15:30")).toContain(SUMMARY);
    await chat.say("não");
    expect(await chat.say("com o profissional 2")).toContain(
      "Horários livres em quinta-feira, 04/03:",
    );
    expect(await chat.say("15:30")).toContain("Corte com Profissional 2, quinta-feira, 04/03");
  });

  it.each([
    ["outro horário", "Horários livres em quinta-feira, 04/03:"],
    ["outro dia", "Para que dia?"],
  ])("diante do resumo, %s também é não", async (text, reply) => {
    const { tenantId, chat } = await atTheSummary();
    expect(await chat.say(text)).toContain(reply);
    expect(await storedAppointments(tenantId)).toEqual([]);
  });

  it("não, obrigado encerra o pedido pela metade, em vez de virar uma dúvida", async () => {
    const { tenantId, chat } = await atTheSummary();
    await chat.say("não");
    expect(await chat.say("não, obrigado")).toBe("Tudo bem. Quando quiser, é só escrever.");
    expect(await chat.stored()).toMatchObject({ status: "automated", consecutiveMisses: 0 });
    // O dia e o serviço que ela tinha escolhido não voltam sozinhos.
    expect(await chat.say("oi")).toContain("Como posso ajudar?");
    expect(await storedAppointments(tenantId)).toEqual([]);
  });

  it("com os horários na tela, outro dia volta aos dias, e outro horário não diz nada", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    expect(await chat.say("agendar", "quinta")).toContain(
      "Horários livres em quinta-feira, 04/03:",
    );
    expect(await chat.say("outro horário")).toContain("Desculpe, não entendi.");
    const reply = await chat.say("outro dia");
    expect(reply).toContain("Para que dia?");
    expect(reply).not.toContain("não entendi");
  });

  it("um sim escrito antes de o resumo chegar não vale", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    // Tudo de uma vez: ela ainda não viu horário nem preço.
    expect(await chat.say("quero marcar", "quinta às 15:30", "sim")).toContain(SUMMARY);
    expect(await storedAppointments(business.tenantId)).toEqual([]);

    // Escrito enquanto o resumo novo saía: o robô já tinha lido a conversa, e ela não o viu.
    await chat.write("quinta às 16h");
    const { sent, resolveProvider } = whileSending(() =>
      receiveMessage(
        business.channel,
        {
          externalId: "wamid.apressada",
          from: { phone: chat.phone, whatsappUserId: null },
          profileName: "Bia",
          sentAt: subSeconds(chat.now(), 1),
          quotedId: null,
          text: "sim",
        },
        chat.now(),
      ),
    );
    await chat.receive({ resolveProvider });
    expect(sent.map(({ content }) => content)).toMatchObject([
      { text: expect.stringContaining("às 16:00") },
      { text: expect.stringContaining("Nada mudou ainda.") },
    ]);
    expect(await storedAppointments(business.tenantId)).toEqual([]);
  });

  it("um sim de antes do resumo, entregue com atraso junto de um obrigada, também não", async () => {
    const { tenantId, channel, chat } = await atTheSummary();
    const { messages } = await chat.stored();
    const summarySentAt = messages.at(-1)?.sentAt ?? chat.now();
    await receiveMessage(
      channel,
      {
        externalId: "wamid.atrasada",
        from: { phone: chat.phone, whatsappUserId: null },
        profileName: "Bia",
        sentAt: subSeconds(summarySentAt, 1),
        quotedId: null,
        text: "sim",
      },
      chat.now(),
    );
    expect(await chat.say("obrigada")).toContain("Nada mudou ainda.");
    expect(await storedAppointments(tenantId)).toEqual([]);
  });

  it("um sim atrasado não marca: mostra o resumo de novo", async () => {
    const { tenantId, chat } = await atTheSummary();
    chat.wait(3 * 60);
    expect(await chat.say("sim")).toBe(
      `Nada mudou ainda. Confira e responda de novo:\n\n${SUMMARY}`,
    );
    expect(await storedAppointments(tenantId)).toEqual([]);
    expect(await chat.say("sim")).toContain("Marcado:");
    expect(await storedAppointments(tenantId)).toHaveLength(1);
  });

  it("o preço mudou depois do resumo: mostra o novo e pergunta outra vez", async () => {
    const { tenantId, chat, service } = await atTheSummary();
    await adminDb.service.update({ where: { id: service.id }, data: { priceCents: 65_00 } });
    const reply = await chat.say("sim");
    expect(reply).toContain("às 15:30, R$ 65,00.\nPosso marcar?");
    expect(await storedAppointments(tenantId)).toEqual([]);
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([{ priceCents: 65_00 }]);
  });

  it("alguém marcou o horário no meio da conversa: oferece os mais próximos", async () => {
    const { tenantId, chat, business } = await atTheSummary();
    await otherCustomerTakes(business, at("15:30"));
    const reply = await chat.say("sim");
    expect(reply).toContain("Esse horário acabou de ser ocupado.");
    expect(reply).toContain("3. quinta-feira, 04/03, às 15:00");
    expect(await storedAppointments(tenantId)).toHaveLength(1);

    await chat.say("3");
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([
      { startsAt: at("15:30"), source: "public_page" },
      { startsAt: at("15:00"), source: "whatsapp" },
    ]);
  });

  it("duas pessoas confirmam o mesmo horário ao mesmo tempo: uma fica com ele", async () => {
    const { tenantId, chat, business } = await atTheSummary();
    const other = startChat(business, { startsAt: chat.now() });
    await other.say("quero marcar", "dia 04/03 às 15:30");
    await chat.write("sim");
    await other.write("sim");

    await Promise.all([chat.receive(), other.receive()]);
    const last = await Promise.all([chat.stored(), other.stored()]);
    const replies = last.map(({ messages }) => messages.at(-1)?.body?.split("\n")[0]).sort();
    expect(replies).toEqual([
      "Esse horário acabou de ser ocupado.",
      expect.stringMatching(/^Marcado: Corte com Rita/),
    ]);
    expect(await storedAppointments(tenantId)).toHaveLength(1);
  });

  it("um segundo sim, depois de marcado, não marca de novo nem confunde", async () => {
    const { tenantId, chat } = await atTheSummary();
    await chat.say("sim");
    expect(await chat.say("sim")).toBe("");
    expect(await chat.say("não, obrigada")).toBe("");
    expect(await storedAppointments(tenantId)).toHaveLength(1);
    expect(await chat.stored()).toMatchObject({ consecutiveMisses: 0 });
  });

  it("o worker morre logo depois de marcar: ela é avisada, escreva o que escrever", async () => {
    const { tenantId, chat } = await atTheSummary();
    const handlers = createHandlers(null);
    const { work } = handlers["conversation.received"];
    const dies: typeof work = async (event) => {
      await work?.(event);
      throw new Error("o processo morreu");
    };
    await chat.write("sim");
    const replies = await chat.receive({
      handlers: { ...handlers, "conversation.received": { work: dies } },
    });
    await chat.write("quero marcar para sexta também");
    chat.wait(1);
    replies.push(...(await chat.receive()));
    expect(replies.join("\n").match(/Marcado: Corte com Rita/g)).toHaveLength(1);
    expect(await storedAppointments(tenantId)).toHaveLength(1);
  });

  it("a equipe assumiu enquanto o sim era gravado: nada é marcado, e o robô se cala", async () => {
    const { tenantId, chat, professional } = await atTheSummary();
    const { membership } = await createMember(tenantId);
    const { id: conversationId } = await chat.stored();
    await chat.write("sim");
    const receiving = await adminDb.$transaction(async (tx) => {
      // O turno já leu a conversa e espera a agenda para marcar.
      await tx.$executeRaw`SELECT app.lock_agenda(${professional.id}::uuid)`;
      const replies = chat.receive();
      await untilQueuedFor(professional.id);
      await takeConversation({ tenantId, conversationId, actor: staffActor(membership.id) });
      return { replies };
    });
    expect(await receiving.replies).toEqual([]);
    chat.wait(1);
    expect(await chat.receive()).toEqual([]);
    expect(await storedAppointments(tenantId)).toEqual([]);
    expect(await chat.stored()).toMatchObject({ status: "human" });
  });

  it("limite de horários em aberto: a conversa explica, e nada é marcado", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer } = business;
    for (let day = 5; day < 15; day += 1) {
      await bookFor(business, {
        startsAt: at("10:00", `2027-03-${String(day).padStart(2, "0")}`),
      });
    }
    const chat = startChat(business, { phone: customer.phone });
    await chat.say("agendar", "quinta às 15:30");
    const reply = await chat.say("sim");
    expect(reply).not.toContain("Marcado");
    expect(reply).toContain("1. Agendar");
    expect(await storedAppointments(tenantId)).toHaveLength(10);
  });
});

describe("remarcar e cancelar", () => {
  /** Alguém com Corte marcado para quinta às 10:00. */
  async function withAppointment(options?: Parameters<typeof createOpenBusiness>[0]) {
    const business = await createOpenBusiness(options);
    const booked = await bookFor(business);
    const chat = startChat(business, { phone: business.customer.phone });
    return { ...business, business, booked, chat };
  }

  it("remarca: mostra de onde para onde, e só muda com o sim", async () => {
    const { tenantId, booked, chat } = await withAppointment();
    expect(await chat.say("quero remarcar")).toContain("Para que dia?");
    expect(await chat.say("sexta às 14h")).toBe(
      "Mudar Corte com Rita, quinta-feira, 04/03, às 10:00\npara sexta-feira, 05/03, às 14:00, com Rita?\nResponda SIM ou NÃO.",
    );
    expect(await storedAppointments(tenantId)).toHaveLength(1);
    expect(await chat.say("sim")).toBe("Remarcado: Corte com Rita, sexta-feira, 05/03, às 14:00.");
    expect(await storedAppointments(tenantId)).toMatchObject([
      { id: booked.id, status: "rescheduled" },
      { startsAt: at("14:00", "2027-03-05"), status: "confirmed", rescheduledFromId: booked.id },
    ]);
  });

  it("não ao resumo e, por escrito, outro dia: continua sendo uma troca", async () => {
    const { tenantId, chat } = await withAppointment();
    await chat.say("remarcar");
    await chat.say("sexta às 14h");
    expect(await chat.say("não")).toContain("Tudo bem, seu horário continua como estava.");
    expect(await chat.say("outro dia")).toContain("Para que dia?");
    expect(await chat.say("sábado às 9h")).toContain(
      "Mudar Corte com Rita, quinta-feira, 04/03, às 10:00\npara sábado, 06/03, às 09:00",
    );
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([
      { status: "rescheduled" },
      { startsAt: at("09:00", "2027-03-06"), status: "confirmed" },
    ]);
  });

  it("empurra 15 minutos: o próprio horário não conta como ocupado", async () => {
    const { tenantId, chat } = await withAppointment();
    await chat.say("remarcar");
    expect(await chat.say("quinta às 10:15")).toContain("para quinta-feira, 04/03, às 10:15");
    await chat.say("sim");
    expect((await storedAppointments(tenantId)).at(-1)).toMatchObject({
      startsAt: at("10:15"),
      status: "confirmed",
    });
  });

  it("remarcar para o mesmo horário não é remarcar", async () => {
    const { tenantId, chat } = await withAppointment();
    await chat.say("remarcar");
    const reply = await chat.say("quinta às 10h");
    expect(reply).not.toContain("Responda SIM");
    expect(reply).toContain("1. Agendar");
    expect(await storedAppointments(tenantId)).toHaveLength(1);
  });

  it("cancela só com o sim, e o não deixa como estava", async () => {
    const { tenantId, chat } = await withAppointment();
    const question = "Cancelar Corte com Rita, quinta-feira, 04/03, às 10:00? Responda SIM ou NÃO.";
    expect(await chat.say("cancelar")).toBe(
      `Olá! Aqui é o atendimento automático de Negócio de teste. Meu nome é Assistente.\n\n${question}`,
    );
    expect(await chat.say("não")).toBe("Tudo bem, seu horário continua marcado.");
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "confirmed" }]);

    expect(await chat.say("cancelar")).toBe(question);
    expect(await chat.say("sim")).toContain("Cancelado: Corte com Rita");
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "cancelled" }]);
  });

  it("com mais de um horário marcado, pergunta qual", async () => {
    const { tenantId, business, chat } = await withAppointment();
    await bookFor(business, { startsAt: at("11:00", "2027-03-05") });
    expect(await chat.say("quero cancelar")).toContain(
      "Qual você quer cancelar?\n\n1. Corte com Rita, quinta-feira, 04/03, às 10:00\n2. Corte com Rita, sexta-feira, 05/03, às 11:00",
    );
    expect(await chat.say("2")).toContain("Cancelar Corte com Rita, sexta-feira, 05/03");
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([
      { startsAt: at("10:00"), status: "confirmed" },
      { startsAt: at("11:00", "2027-03-05"), status: "cancelled" },
    ]);
  });

  it("quem não tem horário marcado fica sabendo", async () => {
    const business = await createOpenBusiness();
    // O horário é de outra pessoa.
    await bookFor(business);
    const chat = startChat(business);
    const reply = await chat.say("cancelar");
    expect(reply).toContain("Você não tem horário marcado por aqui.");
    expect(reply).not.toContain("quinta-feira");
  });

  it("fora do prazo do negócio, explica logo e não pergunta nada", async () => {
    const { tenantId, chat } = await withAppointment({
      settings: { cancelMinNoticeMinutes: 7 * 24 * 60, rescheduleMinNoticeMinutes: 7 * 24 * 60 },
    });
    for (const request of ["cancelar", "remarcar"]) {
      const reply = await chat.say(request);
      expect(reply).toContain("O prazo para mudar este agendamento pela internet já passou.");
      expect(reply).toContain("4. Falar com atendente");
    }
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "confirmed" }]);
  });

  it("a equipe cancelou enquanto o cliente remarcava: o sim não ressuscita o horário", async () => {
    const { tenantId, booked, chat } = await withAppointment();
    await chat.say("remarcar");
    expect(await chat.say("sexta às 14h")).toContain("Responda SIM ou NÃO.");
    await cancelAppointment(
      { tenantId, appointmentId: booked.id, actor: staffActor(), authorize: allowed },
      chat.now(),
    );
    const reply = await chat.say("sim");
    expect(reply).not.toContain("Remarcado");
    expect(await storedAppointments(tenantId)).toMatchObject([{ status: "cancelled" }]);
  });
});

describe("quem some e volta", () => {
  it("dentro do prazo continua de onde estava", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("agendar");
    chat.wait(60);
    expect(await chat.say("4")).toContain("Horários livres em quinta-feira, 04/03:");
  });

  it("depois dele, a lista antiga não vale mais", async () => {
    const business = await createOpenBusiness();
    const chat = startChat(business);
    await chat.say("agendar");
    chat.wait(26 * 60);
    const reply = await chat.say("4");
    expect(reply).toContain("Desculpe, não entendi.");
    expect(reply).toContain("Como posso ajudar?\n\n1. Agendar");
    expect(await storedAppointments(business.tenantId)).toEqual([]);
  });

  it("muda de assunto no meio: recomeça, sem misturar os pedidos", async () => {
    const business = await createOpenBusiness();
    const booked = await bookFor(business, { startsAt: at("10:00", "2027-03-05") });
    const chat = startChat(business, { phone: business.customer.phone });
    await chat.say("agendar", "quinta às 15h");
    expect(await chat.say("cancelar")).toContain("Cancelar Corte com Rita, sexta-feira, 05/03");
    // O sim é ao cancelamento, e o agendamento que ficou para trás não acontece.
    await chat.say("sim");
    expect(await storedAppointments(business.tenantId)).toMatchObject([
      { id: booked.id, status: "cancelled" },
    ]);
  });

  it("um horário de quinta não serve para depois de quinta", async () => {
    const { tenantId, chat } = await atTheSummary();
    chat.wait(4 * 24 * 60);
    const reply = await chat.say("sim");
    expect(reply).toContain("Nada mudou ainda.");
    expect(reply).not.toContain("Posso marcar?");
    expect(await storedAppointments(tenantId)).toEqual([]);
  });
});
