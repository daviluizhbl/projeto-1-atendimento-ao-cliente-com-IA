import { randomUUID } from "node:crypto";
import { addSeconds, subSeconds } from "date-fns";
import { describe, expect, it } from "vitest";
import { receiveMessage } from "@/server/modules/conversations/receive";
import {
  closeConversation,
  releaseConversation,
  takeConversation,
} from "@/server/modules/conversations/staff-actions";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { startChat } from "../support/conversation";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createMember,
  createOpenBusiness,
} from "../support/fixtures";
import { processEvents } from "../support/outbox";
import {
  allowed,
  at,
  bookFor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
} from "../support/scheduling";

// A conversa só lembra a última pergunta que fez. Aqui a pessoa responde a outra, ou a nenhuma.

const DAY_BEFORE = addMinutes(at("10:00"), -24 * 60);
const ASKED_AGAIN =
  "Só para eu não errar:\n\nPodemos contar com você? Corte com Rita, quinta-feira, 04/03, às 10:00.\nResponda SIM ou NÃO.";
const OPTIONS = "Tudo bem. O que você prefere?\n\n1. Remarcar\n2. Cancelar\n3. Falar com atendente";

/** Alguém com horário na quinta às 10h, um pouco antes de o lembrete sair. */
async function beforeReminder() {
  const business = await createOpenBusiness();
  const { tenantId } = business;
  const { id: appointmentId } = await bookFor(business);
  const startsAt = addMinutes(DAY_BEFORE, -5);
  const chat = startChat(business, { phone: business.customer.phone, startsAt });
  /** O lembrete chega, pedindo confirmação. Devolve o ID dele no WhatsApp. */
  const remind = async (): Promise<string | null> => {
    chat.wait(6);
    await processEvents(tenantId, chat.now());
    return (await chat.stored()).messages.at(-1)?.externalId ?? null;
  };
  const statuses = async () =>
    (await storedAppointments(tenantId)).map(({ status }) => status as string);
  return { ...business, business, appointmentId, chat, remind, statuses };
}

describe("o sim é a outra pergunta", () => {
  it("citou o lembrete, com um resumo mais novo na tela: não marca, confirma a presença", async () => {
    const { tenantId, chat, remind, statuses } = await beforeReminder();
    const reminderId = await remind();
    expect(await chat.say("agendar", "dia 10/03 às 11h")).toContain("Posso marcar?");

    expect(await chat.replyTo(reminderId, "SIM")).toBe(ASKED_AGAIN);
    expect(await statuses()).toEqual(["pending_confirmation"]);
    const reply = await chat.say("sim");
    expect(reply).toContain("Presença confirmada: Corte com Rita, quinta-feira, 04/03, às 10:00.");
    // O que ela estava marcando continua de onde parou, e ainda pede o próprio sim.
    expect(reply).toContain("Corte com Rita, quarta-feira, 10/03, às 11:00, R$ 50,00.");
    expect(await statuses()).toEqual(["confirmed"]);
    await chat.say("sim");
    expect(await storedAppointments(tenantId)).toMatchObject([
      { startsAt: at("10:00") },
      { startsAt: at("11:00", "2027-03-10") },
    ]);
  });

  it("não ao lembrete, e não, obrigado às opções: encerra, sem perguntar outra vez", async () => {
    const { chat, remind, statuses } = await beforeReminder();
    await remind();
    expect(await chat.say("não")).toContain("O que você prefere?");
    expect(await chat.say("agora não, valeu")).toBe("Tudo bem. Quando quiser, é só escrever.");
    expect(await statuses()).toEqual(["pending_confirmation"]);
    // Mudou de ideia: o lembrete ainda vale.
    expect(await chat.say("sim")).toBe(ASKED_AGAIN);
  });

  it("citar o próprio resumo responde a ele", async () => {
    const { chat, statuses } = await beforeReminder();
    await chat.say("agendar", "dia 10/03 às 11h");
    const summaryId = (await chat.stored()).messages.at(-1)?.externalId ?? null;
    expect(await chat.replyTo(summaryId, "sim")).toContain("Marcado: Corte com Rita");
    expect(await statuses()).toEqual(["confirmed", "confirmed"]);
  });

  it.each(["processing", "pending"] as const)(
    "o lembrete saiu e o worker morreu antes de anotar (%s): espera saber, em vez de marcar",
    async (status) => {
      const { tenantId, chat, statuses } = await beforeReminder();
      expect(await chat.say("agendar", "dia 10/03 às 11h")).toContain("Posso marcar?");
      chat.wait(6);
      await adminDb.outboxEvent.updateMany({
        where: { tenantId, type: "reminder.due", availableAt: { lte: chat.now() } },
        data: { status, sentAt: chat.now(), availableAt: addSeconds(chat.now(), 60) },
      });
      expect(await chat.say("sim")).toBe("");
      expect(await statuses()).toEqual(["confirmed"]);

      // Outra tentativa anota o lembrete, sem mandá-lo de novo, e o sim encontra a pergunta dele.
      chat.wait(2);
      expect(await processEvents(tenantId, chat.now())).toEqual([]);
      chat.wait(1);
      const [reply = "", ...others] = await chat.receive();
      expect(reply).toContain("Presença confirmada: Corte com Rita, quinta-feira, 04/03");
      expect(reply).toContain("Corte com Rita, quarta-feira, 10/03, às 11:00, R$ 50,00.");
      expect(others).toEqual([]);
      expect(await statuses()).toEqual(["confirmed"]);
    },
  );

  it("o lembrete de outra pessoa saindo neste instante não atrasa ninguém", async () => {
    const { business, tenantId, chat, statuses } = await beforeReminder();
    const other = await createCustomer(tenantId);
    await bookFor(business, { startsAt: at("10:30"), customer: { id: other.id } });
    await chat.say("agendar", "dia 10/03 às 11h");
    chat.wait(36);
    await adminDb.outboxEvent.updateMany({
      where: { tenantId, type: "reminder.due", availableAt: { lte: at("11:00", "2027-03-03") } },
      data: { status: "processing", availableAt: addSeconds(chat.now(), 60) },
    });
    await adminDb.appointment.updateMany({
      where: { tenantId, startsAt: at("10:00") },
      data: { customerId: other.id },
    });
    expect(await chat.say("sim")).toContain("Marcado:");
    expect(await statuses()).toHaveLength(3);
  });

  it("dois lembretes seguidos: cada um recebe a sua resposta", async () => {
    const { business, tenantId, chat, remind, statuses } = await beforeReminder();
    await bookFor(business, { startsAt: at("10:30") });
    await remind();
    chat.wait(30);
    await processEvents(tenantId, chat.now());
    expect(await statuses()).toEqual(["pending_confirmation", "pending_confirmation"]);

    const reply = await chat.say("sim");
    expect(reply).toContain("Presença confirmada: Corte com Rita, quinta-feira, 04/03, às 10:30.");
    expect(reply).toContain(
      "Podemos contar com você? Corte com Rita, quinta-feira, 04/03, às 10:00.",
    );
    expect(await chat.say("sim")).toContain("Presença confirmada");
    expect(await statuses()).toEqual(["confirmed", "confirmed"]);
  });
});

describe("o sim veio antes de dar tempo de ler a pergunta", () => {
  /** Dois lembretes na tela, e o "sim" dela ao segundo: a resposta já pergunta do primeiro. */
  async function confirmsOneOfTwo() {
    const { business, tenantId, chat, remind, statuses } = await beforeReminder();
    await bookFor(business, { startsAt: at("10:30") });
    await remind();
    chat.wait(30);
    await processEvents(tenantId, chat.now());
    expect(await chat.say("sim")).toContain("Podemos contar com você?");
    expect(await statuses()).toEqual(["pending_confirmation", "confirmed"]);
    return { chat, statuses };
  }

  it.each(["sim", "Sim, confirmo", "vou sim"])(
    "repetiu o sim (%s): não confirma o outro horário, perguntado no meio",
    async (again) => {
      const { chat, statuses } = await confirmsOneOfTwo();
      expect(await chat.blurt(again)).toBe(ASKED_AGAIN);
      expect(await statuses()).toEqual(["pending_confirmation", "confirmed"]);
      expect(await chat.say("sim")).toContain("Presença confirmada");
      expect(await statuses()).toEqual(["confirmed", "confirmed"]);
    },
  );

  it("citou a pergunta: por mais depressa que seja, é a ela que responde", async () => {
    const { chat, statuses } = await confirmsOneOfTwo();
    const questionId = (await chat.stored()).messages.at(-1)?.externalId ?? null;
    expect(await chat.blurt("sim", questionId)).toContain("Presença confirmada");
    expect(await statuses()).toEqual(["confirmed", "confirmed"]);
  });

  it("repetiu o sim ao lembrete: não marca o que ele tinha interrompido", async () => {
    const { chat, remind, statuses } = await beforeReminder();
    expect(await chat.say("agendar", "dia 10/03 às 11h")).toContain("Posso marcar?");
    await remind();
    expect(await chat.say("sim")).toContain("Posso marcar?");

    const reply = await chat.blurt("sim");
    expect(reply).toContain("Só para eu não errar:\n\nCorte com Rita, quarta-feira, 10/03");
    expect(await statuses()).toEqual(["confirmed"]);
    expect(await chat.say("sim")).toContain("Marcado: Corte com Rita, quarta-feira, 10/03");
    expect(await statuses()).toEqual(["confirmed", "confirmed"]);
  });

  it("o lembrete chegou enquanto ela respondia ao resumo: pergunta, em vez de adivinhar", async () => {
    const { chat, remind, statuses } = await beforeReminder();
    expect(await chat.say("agendar", "dia 10/03 às 11h")).toContain("Posso marcar?");
    await remind();
    expect(await chat.blurt("sim")).toBe(ASKED_AGAIN);
    expect(await statuses()).toEqual(["pending_confirmation"]);
  });

  it("escolheu e já respondeu: quem espera pelo resumo não precisa de tempo", async () => {
    const { chat, statuses } = await beforeReminder();
    expect(await chat.say("agendar", "dia 10/03 às 11h")).toContain("Posso marcar?");
    expect(await chat.blurt("sim")).toContain("Marcado: Corte com Rita");
    expect(await statuses()).toEqual(["confirmed", "confirmed"]);
  });
});

describe("o número é da lista que a pessoa viu", () => {
  const SERVICES =
    "Qual serviço você quer?\n\n1. Barba: R$ 30,00, 15 min\n2. Corte: R$ 50,00, 30 min";
  const TO_BE_SURE = "Só para eu não errar:\n\n";

  /** Alguém com a lista de serviços na tela, que veio logo depois do menu. */
  async function atTheServices() {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const beard = await adminDb.service.create({
      data: { tenantId, name: "Barba", durationMinutes: 15, priceCents: 30_00 },
    });
    await adminDb.professionalService.create({
      data: { tenantId, serviceId: beard.id, professionalId: business.professional.id },
    });
    const chat = startChat(business);
    await chat.say("oi");
    const menuId = (await chat.stored()).messages.at(-1)?.externalId ?? null;
    expect(await chat.say("agendar")).toBe(SERVICES);
    const listSentAt = (await chat.stored()).messages.at(-1)?.sentAt ?? chat.now();
    /** Uma mensagem dela que ficou presa no caminho e só chegou agora. */
    const deliverLate = (text: string, sentAt: Date) =>
      receiveMessage(
        business.channel,
        {
          externalId: `wamid.${randomUUID()}`,
          from: { phone: chat.phone, whatsappUserId: null },
          profileName: "Bia",
          sentAt,
          quotedId: null,
          text,
        },
        chat.now(),
      );
    return { ...business, beard, chat, menuId, listSentAt, deliverLate };
  }

  it("escrito para o menu e entregue depois da lista de serviços: pergunta de novo", async () => {
    const { chat, listSentAt, deliverLate } = await atTheServices();
    chat.wait(10);
    await deliverLate("1", subSeconds(listSentAt, 3));
    expect(await chat.receive()).toEqual([`${TO_BE_SURE}${SERVICES}`]);
    // Perguntar outra vez não é ter entendido errado, e nada foi escolhido por ela.
    expect(await chat.stored()).toMatchObject({
      consecutiveMisses: 0,
      state: { plan: { goal: "book" } },
    });
    expect(await chat.say("2")).toContain("Para que dia?");
  });

  it("só o número se perde: o que ela disse por escrito continua valendo", async () => {
    const { chat, listSentAt, deliverLate } = await atTheServices();
    await deliverLate("1", subSeconds(listSentAt, 3));
    expect(await chat.say("corte, quinta às 15h")).toContain("Corte com Rita, quinta-feira");
  });

  it("citou uma lista antiga: o número não é da nova", async () => {
    const { chat, menuId } = await atTheServices();
    expect(await chat.replyTo(menuId, "1")).toBe(`${TO_BE_SURE}${SERVICES}`);
  });

  it("citou a lista que está na tela, ou respondeu na mesma hora: escolhe dela", async () => {
    const { chat } = await atTheServices();
    const listId = (await chat.stored()).messages.at(-1)?.externalId ?? null;
    expect(await chat.replyTo(listId, "2")).toContain("Para que dia?");
    expect(await chat.blurt("4")).toContain("Horários livres em quinta-feira, 04/03:");
  });

  it("um aviso no meio não troca a lista: o número continua sendo dela", async () => {
    const { chat, remind } = await beforeReminder();
    expect(await chat.say("agendar")).toContain("Para que dia?");
    await remind();
    expect(await chat.say("4")).toContain("Horários livres em");
  });

  it("escrito antes de qualquer pergunta: o robô se apresenta, como sempre", async () => {
    const chat = startChat(await createOpenBusiness());
    expect(await chat.say("1")).toContain("Como posso ajudar?");
  });
});

describe("a equipe mexeu na conversa com a pergunta do lembrete no ar", () => {
  type Target = Parameters<typeof closeConversation>[0];

  it.each<[string, (target: Target) => Promise<void>]>([
    ["encerrou", closeConversation],
    [
      "assumiu e devolveu ao robô",
      async (target) => {
        await takeConversation(target);
        await releaseConversation(target);
      },
    ],
  ])("%s: o sim é perguntado de novo, e não se perde", async (_, interfere) => {
    const { tenantId, chat, remind, statuses } = await beforeReminder();
    await remind();
    const { membership } = await createMember(tenantId);
    await interfere({
      tenantId,
      conversationId: (await chat.stored()).id,
      actor: staffActor(membership.id),
      lastReceivedId: null,
    });

    expect(await chat.say("sim")).toContain(ASKED_AGAIN);
    expect(await statuses()).toEqual(["pending_confirmation"]);
    expect(await chat.say("sim")).toContain("Presença confirmada");
    expect(await statuses()).toEqual(["confirmed"]);
  });
});

type StaffChange = "rescheduled" | "cancelled";

/** A equipe passa o horário de quinta para as 15h, ou o cancela. */
async function changeByStaff(
  change: StaffChange,
  { tenantId, appointmentId }: { tenantId: string; appointmentId: string },
  now: Date,
): Promise<void> {
  const target = { actor: staffActor(), authorize: allowed, tenantId, appointmentId };
  if (change === "cancelled") await cancelAppointment(target, now);
  else {
    const move = { ...target, source: "panel" as const, startsAt: at("15:00") };
    await rescheduleAppointment(move, newRequest(), now);
  }
}

describe("resposta a um aviso que não pergunta nada", () => {
  /** A equipe muda o horário de quinta às 10h, e o cliente fica sabendo. `others`: os que ele já tinha. */
  async function changedByStaff(change: StaffChange, ...others: string[]) {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    for (const clock of others) await bookFor(business, { startsAt: at(clock) });
    const { id: appointmentId } = await bookFor(business);
    await changeByStaff(change, { tenantId, appointmentId }, NOW);
    const chat = startChat(business, { phone: business.customer.phone });
    expect(await processEvents(tenantId, chat.now())).toMatchObject([{ content: { change } }]);
    return { ...business, chat };
  }

  it.each([
    ...["Não posso", "não vou poder ir", "não", "não posso, obrigada", "Não, obrigada"],
    ...[
      "não vou conseguir",
      "Infelizmente nesse horário não consigo",
      "esse horário não dá pra mim",
    ],
  ])(
    "a equipe mudou o horário e a pessoa responde %s: mostra o que dá para fazer",
    async (refusal) => {
      const { chat } = await changedByStaff("rescheduled");
      expect(await chat.say(refusal)).toBe(OPTIONS);
      expect(await chat.say("2")).toContain(
        "Cancelar Corte com Rita, quinta-feira, 04/03, às 15:00?",
      );
    },
  );

  it.each<[StaffChange, string]>([
    ["rescheduled", "sem problemas"],
    ["rescheduled", "Obrigada pelo aviso!"],
    ["rescheduled", "tudo bem"],
    ["cancelled", "Tudo bem, obrigado por avisar"],
    ["cancelled", "poxa, que pena"],
  ])("aviso: %s. Quem só agradece (%s) não recebe outra mensagem", async (change, thanks) => {
    const { chat } = await changedByStaff(change);
    // Responde no dia seguinte.
    chat.wait(20 * 60);
    expect(await chat.say(thanks)).toBe("");
  });

  it("tudo bem?, com interrogação, é um cumprimento", async () => {
    const { chat } = await changedByStaff("rescheduled");
    expect(await chat.say("tudo bem?")).toContain("Como posso ajudar?");
  });

  it("quem não pode vir e não respondeu ao lembrete simples também é atendido", async () => {
    const business = await createOpenBusiness();
    await adminDb.reminderRule.updateMany({
      where: { tenantId: business.tenantId },
      data: { asksForConfirmation: false },
    });
    await bookFor(business);
    const phone = business.customer.phone;
    const chat = startChat(business, { phone, startsAt: DAY_BEFORE });
    await processEvents(business.tenantId, chat.now());
    expect(await chat.say("não vou poder ir")).toBe(OPTIONS);
  });

  it.each([
    "sim",
    "quero remarcar",
    "queria remarcar, por favor",
    "quero outro horário",
    "outro dia",
  ])("a equipe cancelou e convidou a marcar outro: %s começa a marcar", async (answer) => {
    // Tem outro horário, e não é nele que ela quer mexer.
    const { chat } = await changedByStaff("cancelled", "16:00");
    // Responde no dia seguinte: o convite não vence.
    chat.wait(20 * 60);
    expect(await chat.say(answer)).toContain("Para que dia?");
    expect(await chat.say("05/03 às 14h")).toContain(
      "Corte com Rita, sexta-feira, 05/03, às 14:00, R$ 50,00.\nPosso marcar?",
    );
  });

  it("quem responde ao cancelamento já com o dia e a hora vai direto ao resumo", async () => {
    const { chat } = await changedByStaff("cancelled");
    expect(await chat.say("pode ser 05/03 às 14h?")).toContain("Posso marcar?");
  });

  it("quem já marcou outro depois do cancelamento fala do novo", async () => {
    const { chat, ...business } = await changedByStaff("cancelled");
    await bookFor(business, { startsAt: at("16:00") });
    expect(await chat.say("quero remarcar")).toContain("Para que dia?");
    expect(await chat.say("05/03 às 14h")).toContain(
      "Mudar Corte com Rita, quinta-feira, 04/03, às 16:00",
    );
  });

  it.each(["quero outro horário", "outro dia"])(
    "a equipe mudou o horário e a pessoa responde %s: é o novo que não serve",
    async (answer) => {
      const { chat } = await changedByStaff("rescheduled");
      expect(await chat.say(answer)).toContain("Para que dia?");
      expect(await chat.say("05/03 às 14h")).toContain(
        "Mudar Corte com Rita, quinta-feira, 04/03, às 15:00\npara sexta-feira, 05/03, às 14:00",
      );
    },
  );

  it.each([
    ["Não, obrigada", /^$/],
    ["não", /^Tudo bem\.\n\nComo posso ajudar\?/],
  ])("quem recusa o convite com %s não é perguntado do outro horário", async (refusal, reply) => {
    const { chat, ...business } = await changedByStaff("cancelled");
    await bookFor(business, { startsAt: at("15:00") });
    expect(await chat.say(refusal)).toMatch(reply);
  });

  it("não, sem nenhum horário marcado, recebe o menu", async () => {
    const { chat } = await changedByStaff("cancelled");
    expect(await chat.say("não")).toContain("Como posso ajudar?\n\n1. Agendar");
  });

  describe("o lembrete do horário antigo tinha ficado sem resposta", () => {
    async function changedAfterReminder(change: StaffChange) {
      const { tenantId, appointmentId, chat, remind, statuses } = await beforeReminder();
      await remind();
      chat.wait(30);
      await changeByStaff(change, { tenantId, appointmentId }, chat.now());
      expect(await processEvents(tenantId, chat.now())).toMatchObject([{ content: { change } }]);
      chat.wait(10);
      return { chat, statuses };
    }

    it("a equipe mudou o horário, e a pessoa não pode: mostra o que dá para fazer", async () => {
      const { chat } = await changedAfterReminder("rescheduled");
      expect(await chat.say("não posso")).toBe(OPTIONS);
      expect(await chat.say("2")).toContain(
        "Cancelar Corte com Rita, quinta-feira, 04/03, às 15:00?",
      );
    });

    it("sim ao horário novo: pergunta por ele, que ainda está a confirmar", async () => {
      const { chat, statuses } = await changedAfterReminder("rescheduled");
      expect(await chat.say("sim")).toBe(ASKED_AGAIN.replace("10:00", "15:00"));
      expect(await statuses()).toEqual(["rescheduled", "pending_confirmation"]);
      expect(await chat.say("sim")).toContain("Presença confirmada");
      expect(await statuses()).toEqual(["rescheduled", "confirmed"]);
    });

    it.each([
      ["sim", /^Para que dia\?/],
      ["não, obrigada", /^$/],
    ])("a equipe cancelou e convidou a marcar outro: %s é ao convite", async (answer, reply) => {
      const { chat } = await changedAfterReminder("cancelled");
      expect(await chat.say(answer)).toMatch(reply);
    });
  });
});

it("tudo bem, diante do que o robô acabou de dizer, é um ok, e não um cumprimento", async () => {
  const { chat, statuses } = await beforeReminder();
  await chat.say("agendar", "dia 10/03 às 11h");
  const reply = await chat.say("tudo bem");
  expect(reply).toMatch(/^Ainda falta a sua confirmação\./);
  expect(reply).toContain("Corte com Rita, quarta-feira, 10/03, às 11:00, R$ 50,00.");
  expect(await chat.say("sim")).toContain("Marcado: Corte com Rita");
  expect(await chat.say("Tudo bem!")).toBe("");
  expect(await statuses()).toEqual(["confirmed", "confirmed"]);
  // Horas depois, é alguém começando outra conversa.
  chat.wait(5 * 60);
  expect(await chat.say("tudo bem")).toContain("Como posso ajudar?");
});

it("não vou poder ir, diante de cancelar?, não é não: pergunta de novo", async () => {
  const { chat, statuses } = await beforeReminder();
  const question = "Cancelar Corte com Rita, quinta-feira, 04/03, às 10:00? Responda SIM ou NÃO.";
  expect(await chat.say("cancelar")).toContain(question);
  const reply = await chat.say("não vou poder ir");
  expect(reply).not.toContain("continua marcado");
  expect(reply).toContain(question);
  await chat.say("sim");
  expect(await statuses()).toEqual(["cancelled"]);
});
