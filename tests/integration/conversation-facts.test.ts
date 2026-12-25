import { beforeEach, describe, expect, it } from "vitest";
import type { Interpret } from "@/server/modules/ai/interpreter";
import { interpretation } from "../support/ai";
import { startChat } from "../support/conversation";
import { adminDb, createOpenBusiness, type OpenBusinessFixture } from "../support/fixtures";

// O que o robô sabe do negócio é o que a equipe escreveu. A IA não entra na resposta: no máximo,
// diz que a mensagem também pede outra coisa.

const ADDRESS = "Nosso endereço: Rua das Flores, 10";
const PAYMENT = "Formas de pagamento: Pix e cartão";
const PARKING = "Temos convênio com o estacionamento ao lado.";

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

  it("reclamação que cita pagamento continua indo para a equipe", async () => {
    const chat = startChat(business, {
      interpret: thinks({ intent: "other", category: "suporte", needs_human: true }),
    });
    const reply = await chat.say("me cobraram duas vezes no cartão e ninguém resolve");
    expect(reply).not.toContain(PAYMENT);
    expect((await chat.stored()).status).toBe("waiting_human");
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
