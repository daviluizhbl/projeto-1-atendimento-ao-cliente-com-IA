import { describe, expect, it } from "vitest";
import { plain } from "@/lib/plain-text";
import { asksBeside, factsOf, findFacts, readFacts, tell, type Fact } from "./facts";

const business = {
  name: "Barbearia do Largo",
  phone: null,
  timezone: "America/Sao_Paulo",
  cancelMinNoticeMinutes: 0,
  rescheduleMinNoticeMinutes: 0,
};
const parking: Fact = {
  keywords: ["estacionamento", "vaga para carro"].map(plain),
  answer: "Temos convênio com o estacionamento ao lado.",
};
const wifi: Fact = { keywords: ["Wi-Fi"].map(plain), answer: "A senha está no balcão." };

const address = "Rua das Flores, 10";
const paymentMethods = "dinheiro, Pix e cartão";
const facts = factsOf({ ...business, address, paymentMethods }, [parking, wifi]);
const answered = (found: Fact[]) => found.map(({ answer }) => answer);
const ADDRESS = `Nosso endereço: ${address}`;
const PAYMENT = `Formas de pagamento: ${paymentMethods}`;

describe("o que a linha inteira pergunta", () => {
  it.each([
    ["Qual o endereço?", [ADDRESS]],
    ["onde vocês ficam", [ADDRESS]],
    ["Onde fica?", [ADDRESS]],
    ["Vocês aceitam Pix?", [PAYMENT]],
    ["quais as formas de pagamento?", [PAYMENT]],
    ["posso pagar com cartão?", [PAYMENT]],
    ["qual o endereço e as formas de pagamento", [ADDRESS, PAYMENT]],
    ["Têm estacionamento?", [parking.answer]],
    ["tem estacionamentos aí?", [parking.answer]],
    ["tem wifi?", [wifi.answer]],
    ["Vocês têm Wi-Fi", [wifi.answer]],
    ["aceitam cartões?", [PAYMENT]],
    ["qual a forma de pagamento?", [PAYMENT]],
  ])("%s", (line, expected) => {
    expect(answered(readFacts(facts, line))).toEqual(expected);
  });

  it.each([
    "o endereço que me passaram estava errado",
    "quero cancelar porque não aceitam cartão",
    "posso pagar depois?",
    "corte amanhã às 15h",
    "wifinho",
    "",
  ])("%s diz outra coisa, ou diz mais que isso", (line) => {
    expect(readFacts(facts, line)).toEqual([]);
  });
});

describe("uma pergunta ao lado de outra coisa", () => {
  it.each([
    "aceitam pix? queria marcar amanhã",
    "queria marcar amanhã, vocês aceitam pix",
    "queria marcar amanhã e vocês aceitam pix?",
    "Oi! Tem wi-fi aí? Preciso trabalhar enquanto espero",
    "corte amanhã às 15h. onde fica?",
    "posso marcar e pagar no cartão?",
  ])("pergunta: %s", (line) => {
    expect(readFacts(facts, line)).toEqual([]);
    expect(asksBeside(facts, line)).toBe(true);
  });

  it.each([
    "queria marcar amanhã, vou pagar no pix",
    "quero marcar para quinta, no pix",
    "quero marcar e pagar no pix",
    "já sei onde fica o endereço, quero marcar",
    "corte amanhã às 15h?",
  ])("só cita, ou nem isso: %s", (line) => {
    expect(asksBeside(facts, line)).toBe(false);
  });
});

describe("o que a frase cita", () => {
  it("acha a palavra no meio de outro pedido", () => {
    const said = "quero marcar um corte, e vocês têm estacionamento?";
    expect(answered(findFacts(facts, said))).toEqual([parking.answer]);
  });

  it("o que a equipe escreveu vem antes do que está no cadastro", () => {
    const howToArrive = { keywords: ["endereco"], answer: "Fica no térreo da galeria." };
    const known = factsOf({ ...business, address, paymentMethods }, [howToArrive]);
    expect(answered(findFacts(known, "qual o endereço?"))).toEqual([howToArrive.answer, ADDRESS]);
  });

  it("não confunde palavra parecida", () => {
    expect(findFacts(facts, "pixel, cartaozinho e enderecado")).toEqual([]);
  });

  /** Uma resposta com uma palavra só. */
  const knowing = (keyword: string): Fact[] => [{ keywords: [plain(keyword)], answer: "Sim." }];

  it.each([
    ["vagas de carro", "vocês têm vaga de carro?"],
    ["vaga de carro", "sobraram vagas de carro?"],
    ["convênios médicos", "aceitam convênio médico?"],
    ["convênio médico", "atendem por convênios médicos?"],
    ["cartão-presente", "vendem cartões presente?"],
    ["animais", "posso levar meu animal?"],
    ["animal", "animais podem entrar?"],
    ["pacotes por mês", "tem pacote por meses?"],
    ["viagens", "e se eu estiver em viagem?"],
    ["corte infantil", "fazem cortes infantis?"],
    ["dias livres", "tem algum dia livre?"],
    ["pé", "quanto fica para fazer os pés?"],
    ["dia útil", "atendem em dias úteis?"],
    ["dia das mães", "tem algo para o dia da mãe?"],
    ["cor", "que cores vocês têm?"],
    ["luzes", "fazem luz no cabelo?"],
    ["horários", "que horário é melhor?"],
  ])("singular ou plural, nos dois lados: %s acha %s", (keyword, said) => {
    expect(answered(findFacts(knowing(keyword), said))).toEqual(["Sim."]);
  });

  it.each([
    ["mês", "me diz o horário"],
    ["mão", "tem promoção para o dia das mães?"],
    ["dose", "queria marcar para um dos meus filhos"],
    ["doses", "queria marcar para um dos meus filhos"],
    ["pelos", "atendem pelo telefone?"],
  ])("palavra parecida não é plural: %s não acha %s", (keyword, said) => {
    expect(findFacts(knowing(keyword), said)).toEqual([]);
  });

  it("não responde sobre pagamento a quem quer o dinheiro de volta", () => {
    expect(findFacts(facts, "quero meu dinheiro de volta")).toEqual([]);
  });

  it("o que o negócio não cadastrou continua sem resposta", () => {
    const bare = factsOf({ ...business, address: null, paymentMethods: null }, []);
    expect(findFacts(bare, "qual o endereço? aceitam pix?")).toEqual([]);
  });
});

it("junta no máximo duas respostas, sem repetir texto", () => {
  expect(tell([parking, parking, wifi])).toBe(`${parking.answer}\n\n${wifi.answer}`);
  expect(answered(findFacts(facts, "endereço, pix, wifi e estacionamento"))).toHaveLength(2);
});
