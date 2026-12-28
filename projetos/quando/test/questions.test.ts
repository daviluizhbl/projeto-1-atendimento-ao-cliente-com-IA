import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, readWhen, type Reading } from "../src/index.ts";

const NOW = { date: "2027-03-03", time: "09:00" };
const today = NOW.date;

/** Como o leitor conta de volta o que entendeu. */
const toldBack = ({ wanted }: Reading): string =>
  wanted.map((option) => describe(option, { today })).join(" / ");

const DESCRIBED: [said: string, told: string][] = [
  ["hoje às 15h", "hoje, às 15h"],
  ["amanhã às 13h30", "amanhã, às 13h30"],
  ["sexta às 10h", "sexta, 5 de março, às 10h"],
  ["1/4 às 9h", "quinta, 1º de abril, às 9h"],
  ["10/01/2028", "segunda, 10 de janeiro de 2028"],
  ["amanhã à uma da tarde", "amanhã, às 13h"],
  ["amanhã de manhã", "amanhã, de manhã"],
  ["sexta à tarde", "sexta, 5 de março, à tarde"],
  ["amanhã depois das 14h", "amanhã, a partir das 14h"],
  ["amanhã antes das 10h", "amanhã, antes das 10h"],
  ["amanhã até as 10h", "amanhã, até as 10h"],
  ["amanhã entre 14h e 16h", "amanhã, entre 14h e 16h"],
  ["amanhã lá pelas 15h", "amanhã, por volta das 15h"],
  ["semana que vem", "de 8 a 14 de março"],
  ["toda quinta às 18h", "às quintas, às 18h"],
  ["terça ou sexta às 9h", "terça, 9 de março, às 9h / sexta, 5 de março, às 9h"],
  ["a partir de segunda", "a partir de 8 de março"],
  ["semana que vem, de segunda a quarta", "de segunda a quarta, de 8 a 14 de março"],
];

void test("conta de volta o que entendeu, para o cliente conferir", () => {
  for (const [said, told] of DESCRIBED) {
    assert.equal(toldBack(readWhen(said, { now: NOW })), told, said);
  }
});

const ASKED: [said: string, question: string][] = [
  ["sexta que vem", "É sexta, 5 de março, ou sexta, 12 de março?"],
  ["quarta às 15h", "É hoje, ou quarta, 10 de março?"],
  ["amanhã às 7", "É 7h da manhã ou 7h da noite?"],
  ["quinta, dia 10 de março", "É quarta, 10 de março, ou quinta, 11 de março?"],
  ["31/02", "Não encontrei essa data. Qual dia você quer?"],
  ["amanhã às 25h", "Não encontrei essa hora. Que horas você quer?"],
  ["dia 1 de março", "Essa data já passou. Qual dia você quer?"],
  ["hoje às 8 da manhã", "8h já passou. Que horas você quer?"],
];

void test("cada dúvida vem com a pergunta que a resolve", () => {
  for (const [said, question] of ASKED) {
    const { doubts } = readWhen(said, { now: NOW });
    assert.deepEqual(
      doubts.map((doubt) => doubt.question),
      [question],
      said,
    );
  }
});

void test("sem dúvida, não há pergunta", () => {
  for (const [said] of DESCRIBED) {
    assert.deepEqual(readWhen(said, { now: NOW }).doubts, [], said);
  }
});
