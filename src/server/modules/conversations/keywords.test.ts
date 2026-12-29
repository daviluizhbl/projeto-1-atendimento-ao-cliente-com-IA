import { describe, expect, it } from "vitest";
import {
  guessTopic,
  isAnyone,
  isCommand,
  isNoThanks,
  readAnswer,
  readCourtesy,
  readNumber,
  readRethink,
  readSensitive,
  readTopic,
  type Command,
} from "./keywords";
import type { Pending } from "./state";

const KINDS: Pending["kind"][] = ["book", "reschedule", "cancel", "attendance", "offer"];

describe("sim e não", () => {
  it.each([
    ...["sim", "Sim!", "SIM", "s", "siiim", "sim, por favor", "Sim, obrigada", "sim quero"],
    ...[
      "sim, muito obrigada",
      "confirmo",
      "Confirmado.",
      "pode confirmar",
      "isso mesmo",
      "ok, confirmo",
      "Bom dia, sim",
    ],
  ])("%s é sim a qualquer pergunta", (text) => {
    expect(KINDS.map((kind) => readAnswer(text, kind))).toEqual(KINDS.map(() => "yes"));
  });

  it.each<[Pending["kind"], string]>([
    ["book", "pode marcar"],
    ["reschedule", "pode trocar"],
    ["cancel", "sim, pode cancelar"],
    ["attendance", "vou sim"],
    ["attendance", "podem contar comigo"],
    ["offer", "quero"],
  ])("a um %s, %s também é sim, e só a ele", (kind, text) => {
    expect(readAnswer(text, kind)).toBe("yes");
    expect(KINDS.filter((other) => other !== kind && readAnswer(text, other) === "yes")).toEqual(
      [],
    );
  });

  it.each(["não", "Nao!", "n", "não, obrigado", "não, muito obrigada", "agora não"])(
    "%s é não",
    (text) => {
      expect(KINDS.map((kind) => readAnswer(text, kind))).toEqual(KINDS.map(() => "no"));
    },
  );

  it.each([
    ["não, obrigado", true],
    ["Não, muito obrigada!", true],
    ["agora não, valeu", true],
    // Só o "não" pode ser resposta a alguma coisa, e "não posso" é um aviso.
    ["não", false],
    ["obrigada", false],
    ["não posso, obrigada", false],
    ["sim, obrigada", false],
  ])("%s encerra o assunto: %s", (text, ends) => {
    expect(isNoThanks(text)).toBe(ends);
  });

  it.each([
    ...["não vou poder ir", "não posso", "não quero mais", "não vou conseguir ir", "não irei"],
    ...["Infelizmente não vou conseguir.", "infelizmente não posso", "não poderei comparecer"],
    ...["nesse horário não consigo", "não posso nesse dia", "esse horário não dá pra mim"],
    ...["aí não dá", "não vai dar pra ir", "não vou querer, obrigada", "não vai dar tempo"],
    ...["hoje não vou conseguir ir", "não posso amanhã", "Hoje, infelizmente, não posso"],
    ...["não dá, hoje não posso"],
  ])("%s é não, menos a quem perguntou se é para cancelar: aí pode ser o contrário", (text) => {
    expect(KINDS.map((kind) => readAnswer(text, kind))).toEqual(
      KINDS.map((kind) => (kind === "cancel" ? null : "no")),
    );
  });

  it.each([
    // Educação não autoriza escrita na agenda.
    ...["ok", "beleza", "claro", "pode ser", "👍", "", "certo", "perfeito"],
    // Diz mais do que sim: precisa ser entendido inteiro.
    ...["sim, mas às 16h", "sim não", "não sei", "sim e quero marcar outro", "sim?? quanto custa"],
    ...["acho que sim", "assim", "simone", "não, pode marcar outro dia", "nao sim"],
    ...["não vou conseguir às 15h", "não posso nesse horário, tem às 17h?", "nesse horário"],
    ...["não consigo marcar", "não dá pra ver o endereço", "hoje"],
  ])("%s não é resposta", (text) => {
    expect(KINDS.map((kind) => readAnswer(text, kind))).toEqual(KINDS.map(() => null));
  });
});

it("uma frase repetida para confundir não prende o worker", () => {
  const phrases = [
    ...["não obrigado", "vou sim", "quero", "sim", "ok", "oi", "tudo bem", "um", "ha"],
    ...["para um outro", "outro dia", "aí não dá aí", "infelizmente não posso ir nesse dia"],
    ...["tudo bem obrigado por avisar", "sem problemas"],
  ];
  const startedAt = performance.now();
  for (const phrase of phrases) {
    // O "x" do fim obriga a tentar todas as maneiras de dividir a frase.
    const text = `${`${phrase} `.repeat(27)}x`;
    for (const kind of KINDS) expect(readAnswer(text, kind)).toBeNull();
    expect([readCourtesy(text), readTopic(text), isCommand("human", text)]).toEqual([
      ...[null, null, false],
    ]);
    expect(readRethink(text)).toBeNull();
  }
  expect(guessTopic("mudar ".repeat(20_000))).toBeNull();
  expect(performance.now() - startedAt).toBeLessThan(500);
});

describe("comandos", () => {
  it.each<[Command, string[]]>([
    [
      "stop",
      [
        ...["PARAR", "pare", "stop", "parar lembretes", "não quero mais receber mensagens"],
        ...["Parar.", "PAREM DE ME MANDAR MENSAGEM", "não me mandem mais mensagens"],
      ],
    ],
    ["resume", ["RECEBER", "voltar a receber lembretes"]],
    ["menu", ["menu", "Voltar", "deixa pra lá", "desisto"]],
    ["human", ["atendente", "quero falar com uma pessoa", "falar com alguém", "Humano"]],
  ])("%s", (command, lines) => {
    expect(lines.filter((line) => !isCommand(command, line))).toEqual([]);
  });

  it.each<[Command, string]>([
    ["stop", "parar de fumar"],
    ["stop", "não quero marcar"],
    ["menu", "cancelar"],
    ["human", "a pessoa que me atendeu foi ótima"],
  ])("não é %s: %s", (command, line) => {
    expect(isCommand(command, line)).toBe(false);
  });
});

describe("assunto", () => {
  it.each([
    ["agendar", "book"],
    ["Quero marcar um horário", "book"],
    ["remarcar", "reschedule"],
    ["preciso mudar meu horário", "reschedule"],
    ["quero trocar de dia", "reschedule"],
    ["desmarcar", "cancel"],
    ["Gostaria de cancelar minha consulta", "cancel"],
    ["quanto custa?", "prices"],
    ["horário de funcionamento", "info"],
  ])("%s: %s, com ou sem IA", (text, topic) => {
    expect(readTopic(text)).toBe(topic);
    expect(guessTopic(text)).toBe(topic);
  });

  it.each([
    ["oi, queria marcar um corte pra amanhã", "book"],
    ["não vou conseguir, dá pra remarcar?", "reschedule"],
    ["infelizmente vou ter que cancelar", "cancel"],
    ["quanto fica a barba?", "prices"],
    ["vocês abrem domingo?", "info"],
  ])("%s: a frase inteira é com a IA; sem ela, %s", (text, topic) => {
    expect(readTopic(text)).toBeNull();
    expect(guessTopic(text)).toBe(topic);
  });

  it.each(["cancelar o de quinta e marcar outro", "bom dia", "corte"])(
    "%s: nem adivinhando",
    (text) => {
      expect(guessTopic(text)).toBeNull();
    },
  );
});

it.each([
  ["Oi, tudo bem?", "greeting"],
  ["Bom dia pessoal", "greeting"],
  ["Obrigada!", "thanks"],
  ["ok valeu", "thanks"],
  ["👍", "thanks"],
  ["kkkk", "thanks"],
  ["sem problemas", "thanks"],
  ["Obrigado por avisar!", "thanks"],
  ["ok, muito obrigada pelo aviso", "thanks"],
  ["Tudo bem, obrigada", "thanks"],
  ["não tem problema", "thanks"],
  ["poxa, que pena", "thanks"],
  ["oi, quero marcar", null],
  ["tive um problema", null],
  ["sem problemas, mas prefiro outro dia", null],
  ["tudo bem marcar amanhã?", null],
])("educação: %s é %s", (text, courtesy) => {
  expect(readCourtesy(text)).toBe(courtesy);
});

it.each([
  ["é uma emergência", "suporte"],
  ["tenho alergia a esmalte", "suporte"],
  ["minha boca inchou desde ontem", "suporte"],
  ["a tinta queimou meu couro cabeludo", "suporte"],
  ["fui cobrada duas vezes", "financeiro"],
  ["quero meu reembolso", "financeiro"],
  ["quero meu dinheiro de volta", "financeiro"],
  ["me devolvam o meu dinheiro", "financeiro"],
  ["fiz o pix ontem e não apareceu, podem ver?", "financeiro"],
  ["Já paguei e ainda não consta aí", "financeiro"],
  ["meu cartão foi passado duas vezes", "financeiro"],
  ["debitaram em dobro", "financeiro"],
  ["posso pagar em 2x no cartão?", null],
  ["dá para passar o cartão duas vezes?", null],
  ["paguei 50 da última vez, ainda é esse o preço?", null],
  ["já passou da hora?", null],
  ["descontaram 20 reais a mais", "financeiro"],
  ["semana passada passaram meu cartão 2x", "financeiro"],
  // O passado é o da semana, e "a mais" é a filha.
  ["semana passada levei a mais velha, agora quero marcar para a mais nova", null],
  ["mês passado fui aí duas vezes, quero marcar de novo", null],
  ["da última vez paguei em 2x, pode ser de novo?", null],
  ["vou reclamar no Procon", "reclamacoes"],
  ["quero marcar um corte", null],
])("assunto delicado: %s é %s", (text, category) => {
  expect(readSensitive(text)).toBe(category);
});

describe("escolher de novo", () => {
  it.each([
    ["Outro dia", "date"],
    ["outra data, por favor", "date"],
    ["tem outro dia?", "date"],
    ["pode ser em outro dia e horário", "date"],
    ["outro horário no mesmo dia", "time"],
    ["Queria outra hora", "time"],
    ["prefiro um outro horário nesse dia", "time"],
    ["no mesmo dia", "time"],
  ])("%s: %s", (line, choice) => {
    expect(readRethink(line)).toBe(choice);
  });

  // Já dizem qual, ou falam de outra coisa: precisam ser entendidas inteiras.
  it.each([
    ...["outro dia às 15h", "outro horário na sexta", "outro", "outro profissional"],
    ...["quero marcar outro horário", "não quero outro dia", "outro dia eu volto"],
  ])("%s: não", (line) => {
    expect(readRethink(line)).toBeNull();
  });
});

it("número de lista e tanto faz", () => {
  expect(["2", "opção 3", "2.", "15"].map(readNumber)).toEqual([2, 3, 2, 15]);
  expect(["às 15h", "123", "dois", "2 e 3"].map(readNumber)).toEqual([null, null, null, null]);
  expect(["tanto faz", "pra mim tanto faz", "qualquer um"].every(isAnyone)).toBe(true);
  expect(isAnyone("qualquer dia com o Rafael")).toBe(false);
});
