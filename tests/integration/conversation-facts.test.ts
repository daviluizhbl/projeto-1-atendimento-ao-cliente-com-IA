import { beforeEach, describe, expect, it } from "vitest";
import type { Interpret } from "@/server/modules/ai/interpreter";
import type { ConversationCategory } from "@/generated/prisma/enums";
import { interpretation } from "../support/ai";
import { startChat, type Chat } from "../support/conversation";
import { adminDb, createOpenBusiness, type OpenBusinessFixture } from "../support/fixtures";

// O que o robô sabe do negócio é o que a equipe escreveu. A IA não entra na resposta: no máximo,
// diz que a mensagem também pede outra coisa.

const ADDRESS = "Nosso endereço: Rua das Flores, 10";
const PAYMENT = "Formas de pagamento: Pix e cartão";
const PARKING = "Temos convênio com o estacionamento ao lado.";
const CALLING_TEAM = "Vou chamar alguém da equipe";

let business: OpenBusinessFixture;
let asked: number;
beforeEach(async () => {
  asked = 0;
  business = await createOpenBusiness();
  const { tenantId } = business;
  await adminDb.tenant.update({
    where: { id: tenantId },
    data: { address: "Rua das Flores, 10", paymentMethods: "Pix e cartão" },
  });
  await adminDb.readyAnswer.create({
    data: { tenantId, title: "Vagas", keywords: ["estacionamento", "vaga"], answer: PARKING },
  });
});

/** Uma IA que entende sempre isto, contando quantas vezes foi chamada. */
const thinks =
  (...overrides: Parameters<typeof interpretation>): Interpret =>
  () => {
    asked++;
    return Promise.resolve({
      kind: "understood",
      interpretation: interpretation(...overrides),
    });
  };
const wantsInfo = thinks({ intent: "ask_info", category: "suporte", needs_human: false });

/** Por que o robô chamou a equipe, ou nulo se ele continua cuidando da conversa. */
async function handoffOf(chat: Chat) {
  const { id, status } = await chat.stored();
  if (status === "automated") return null;
  const { after } = await adminDb.auditLog.findFirstOrThrow({
    where: { entityId: id, action: "handed_over" },
  });
  return after;
}

describe("perguntou só isso", () => {
  it.each([
    ["qual o endereço?", ADDRESS],
    ["onde vocês ficam", ADDRESS],
    ["aceitam cartão?", PAYMENT],
    ["vocês têm estacionamento?", PARKING],
    ["qual o endereço e aceita pix?", `${ADDRESS}\n\n${PAYMENT}`],
  ])("%s", async (question, answer) => {
    const chat = startChat(business, { interpret: wantsInfo });
    expect(await chat.say(question)).toContain(answer);
    // Pergunta exata não gasta IA, e responde igual com ela fora do ar.
    expect(asked).toBe(0);
    expect((await chat.stored()).status).toBe("automated");
    const offline = startChat(business);
    expect(await offline.say(question)).toContain(answer);
  });

  it("responder não faz a pessoa perder o que estava marcando", async () => {
    const chat = startChat(business);
    expect(await chat.say("agendar", "quinta às 11h")).toContain("Posso marcar?");
    const reply = await chat.say("tem estacionamento?");
    expect(reply).toContain(PARKING);
    expect(reply).toContain("Corte com Rita, quinta-feira, 04/03, às 11:00");
    expect(await chat.say("sim")).toContain("Marcado");
  });
});

describe("perguntou no meio de outra coisa", () => {
  it("responde e segue com o pedido", async () => {
    const chat = startChat(business, {
      interpret: thinks({
        intent: "book",
        needs_human: false,
        entities: { service_name: "corte", date: "2027-03-04", time: "11:00" },
      }),
    });
    const reply = await chat.say("queria cortar quinta às 11h, vocês aceitam pix por aí?");
    expect(reply).toContain(PAYMENT);
    expect(reply).toContain("Corte com Rita, quinta-feira, 04/03, às 11:00");
  });

  it("a IA achou que era só dúvida: responde com o que o negócio escreveu", async () => {
    const chat = startChat(business, { interpret: wantsInfo });
    const reply = await chat.say("me fala uma coisa, dá para deixar o carro em alguma vaga?");
    expect(reply).toContain(PARKING);
    expect((await chat.stored()).consecutiveMisses).toBe(0);
  });

  it("sem IA, reconhece a palavra mesmo em uma frase comprida", async () => {
    const chat = startChat(business);
    const reply = await chat.say("minha mãe vai me levar aí, será que ela acha vaga perto?");
    expect(reply).toContain(PARKING);
  });

  it("a IA diz que é com gente: a palavra conhecida não segura a conversa", async () => {
    const chat = startChat(business, {
      interpret: thinks({ intent: "complaint", category: "reclamacoes", needs_human: true }),
    });
    const reply = await chat.say("devolveram meu cartão riscado e ninguém resolve");
    expect(asked).toBe(1);
    expect(reply).not.toContain(PAYMENT);
    expect(await handoffOf(chat)).toMatchObject({ reason: "sensitive", category: "reclamacoes" });
  });

  it("pagamento que deu errado é com a equipe, sem passar pela resposta pronta", async () => {
    const chat = startChat(business);
    const reply = await chat.say("fiz o pix ontem e não apareceu, podem ver?");
    expect(reply).not.toContain(PAYMENT);
    expect(await handoffOf(chat)).toMatchObject({ reason: "sensitive", category: "financeiro" });
  });
});

describe("não era isso que ela perguntou", () => {
  const unsure = thinks({ intent: "ask_info", category: "suporte", confidence: 0.7 });
  it.each<[string, Interpret | null]>([
    ["com a IA fora do ar", null],
    ["com a IA em dúvida", unsure],
  ])("insistiu, %s: vai para a equipe, em vez de ouvir a mesma coisa", async (_, interpret) => {
    const chat = startChat(business, { interpret });
    expect(await chat.say("vocês têm cartão fidelidade?")).toContain(PAYMENT);
    expect(await handoffOf(chat)).toBeNull();
    expect(await chat.say("não, o cartão de juntar pontos")).toContain(CALLING_TEAM);
    expect(await handoffOf(chat)).toMatchObject({ reason: "not_understood" });
  });

  it("até a IA certa de que é dúvida: repetir a mesma resposta conta como não entender", async () => {
    const chat = startChat(business, { interpret: wantsInfo });
    expect(await chat.say("será que a vaga é coberta?")).toContain(PARKING);
    expect(await chat.say("sim, mas a vaga é coberta ou fica no sol?")).toContain(PARKING);
    expect(await chat.say("a vaga, tem telhado?")).toContain(CALLING_TEAM);
  });

  it.each<[string, string, Interpret | null]>([
    ["preço, com a IA fora do ar", "quanto custa o estacionamento?", null],
    ["horário, com a IA certa", "o estacionamento fica aberto até que horas?", wantsInfo],
    ["só a palavra, sem IA nenhuma", "tem estacionamento?", null],
  ])(
    "a pergunta também fala de %s: a mesma resposta não sai para sempre",
    async (_, text, interpret) => {
      const chat = startChat(business, { interpret });
      expect(await chat.say(text)).toContain(PARKING);
      expect(await chat.say(text)).toContain(PARKING);
      expect(await chat.say(text)).toContain(CALLING_TEAM);
      expect(await handoffOf(chat)).toMatchObject({ reason: "not_understood" });
    },
  );

  it("perguntar de novo em outro dia não é insistir", async () => {
    const chat = startChat(business);
    for (let day = 0; day < 4; day += 1) {
      expect(await chat.say("quanto custa o estacionamento?")).toContain(PARKING);
      chat.wait(24 * 60);
    }
    expect(await handoffOf(chat)).toBeNull();
  });

  it("duas dúvidas diferentes não são insistência", async () => {
    const chat = startChat(business, { interpret: wantsInfo });
    expect(await chat.say("será que eu acho vaga por aí?")).toContain(PARKING);
    expect(await chat.say("e lá na hora dá para passar o cartão?")).toContain(PAYMENT);
    expect(await chat.say("então a vaga eu acho fácil?")).toContain(PARKING);
    expect(await handoffOf(chat)).toBeNull();
  });
});

describe("o negócio deixou o assunto com a equipe", () => {
  const onlySolves = (...automatedCategories: ConversationCategory[]) =>
    adminDb.aiSettings.update({
      where: { tenantId: business.tenantId },
      data: { automatedCategories },
    });

  it.each<[string, ConversationCategory]>([
    ["aceitam pix?", "suporte"],
    ["qual o endereço?", "suporte"],
    ["vocês têm estacionamento?", "suporte"],
    ["quanto custa?", "agendamento"],
    ["que horas vocês abrem?", "agendamento"],
    ["quero agendar", "agendamento"],
    ["cancelar", "cancelamentos"],
  ])("%s", async (text, category) => {
    await onlySolves();
    const chat = startChat(business, { interpret: wantsInfo });
    const reply = await chat.say(text);
    expect(reply).toContain(CALLING_TEAM);
    for (const answer of [PAYMENT, ADDRESS, PARKING, "R$", "09:00"]) {
      expect(reply).not.toContain(answer);
    }
    expect(await handoffOf(chat)).toMatchObject({ reason: "not_automated", category });
    // Reconhecido pela palavra: não gasta IA para isso.
    expect(asked).toBe(0);
  });

  it.each(["aceitam pix? queria marcar amanhã", "queria marcar amanhã, vocês aceitam pix?"])(
    "junto de um pedido, na mesma linha, também vai: %s",
    async (text) => {
      await onlySolves("agendamento");
      const chat = startChat(business, {
        interpret: thinks({ intent: "book", needs_human: false }),
      });
      expect(await chat.say(text)).toContain(CALLING_TEAM);
      expect(await handoffOf(chat)).toMatchObject({ reason: "not_automated", category: "suporte" });
    },
  );

  it("mas citar não é perguntar: o pedido segue", async () => {
    await onlySolves("agendamento");
    const chat = startChat(business, { interpret: thinks({ intent: "book", needs_human: false }) });
    expect(await chat.say("queria marcar amanhã, vou pagar no pix")).not.toContain(CALLING_TEAM);
    expect(await handoffOf(chat)).toBeNull();
  });

  it("um assunto desligado não cala os outros", async () => {
    await onlySolves("suporte");
    expect(await startChat(business).say("aceitam pix?")).toContain(PAYMENT);
    await onlySolves("agendamento");
    expect(await startChat(business).say("quanto custa?")).toContain("R$");
  });

  it("nem no meio de uma frase ele responde o que não é dele", async () => {
    await onlySolves("agendamento");
    const chat = startChat(business);
    const reply = await chat.say("minha mãe vai me levar aí, será que ela acha vaga perto?");
    expect(reply).toContain("Desculpe, não entendi.");
    expect(reply).not.toContain(PARKING);
  });

  it("e, sem entender a pergunta, também não conta o horário de funcionamento", async () => {
    await onlySolves("suporte");
    const chat = startChat(business, { interpret: wantsInfo });
    const reply = await chat.say("vocês atendem criança pequena?");
    expect(reply).toContain("Desculpe, não entendi.");
    expect(reply).not.toContain("09:00");
  });
});

it("o que a equipe não ensinou o robô não inventa", async () => {
  await adminDb.tenant.update({
    where: { id: business.tenantId },
    data: { address: null, paymentMethods: null },
  });
  const chat = startChat(business, { interpret: wantsInfo });
  const reply = await chat.say("qual o endereço de vocês?");
  expect(reply).not.toContain("endereço:");
  expect((await chat.stored()).consecutiveMisses).toBe(1);
});
