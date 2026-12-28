import { addSeconds } from "date-fns";
import { describe, expect, it } from "vitest";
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

describe("resposta a um aviso que não pergunta nada", () => {
  const byStaff = { actor: staffActor(), authorize: allowed };

  /** A equipe muda o horário de quinta às 10h, e o cliente fica sabendo. */
  async function changedByStaff(change: "rescheduled" | "cancelled") {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const { id: appointmentId } = await bookFor(business);
    const target = { ...byStaff, tenantId, appointmentId };
    if (change === "cancelled") await cancelAppointment(target, NOW);
    else {
      const move = { ...target, source: "panel" as const, startsAt: at("15:00") };
      await rescheduleAppointment(move, newRequest(), NOW);
    }
    const chat = startChat(business, { phone: business.customer.phone });
    expect(await processEvents(tenantId, chat.now())).toMatchObject([{ content: { change } }]);
    return { ...business, chat };
  }

  it.each(["Não posso", "não vou poder ir", "não", "não posso, obrigada", "Não, obrigada"])(
    "a equipe mudou o horário e a pessoa responde %s: mostra o que dá para fazer",
    async (refusal) => {
      const { chat } = await changedByStaff("rescheduled");
      expect(await chat.say(refusal)).toBe(OPTIONS);
      expect(await chat.say("2")).toContain(
        "Cancelar Corte com Rita, quinta-feira, 04/03, às 15:00?",
      );
    },
  );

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

  it("a equipe cancelou e convidou a marcar outro: sim começa a marcar", async () => {
    const { chat } = await changedByStaff("cancelled");
    // Responde no dia seguinte: o convite não vence.
    chat.wait(20 * 60);
    expect(await chat.say("sim")).toContain("Para que dia?");
  });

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
