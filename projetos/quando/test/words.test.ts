import assert from "node:assert/strict";
import { test } from "node:test";
import { isOneEditAway, wordsOf } from "../src/words.ts";

/** O que `wordsOf` entende de uma frase, em uma linha. */
const canonical = (text: string): string =>
  wordsOf(text)
    .map((word) => word.text)
    .join(" ");

const SAME: [said: string, understood: string][] = [
  ["Amanhã às 15h", "amanha as 15 h"],
  ["AMANHA AS 15H", "amanha as 15 h"],
  ["amnhã as 15hs", "amanha as 15 h"],
  ["amannhã", "amanha"],
  ["hj", "hoje"],
  ["qrt", "quarta"],
  ["qta", "qta"],
  ["seg q vem", "segunda que vem"],
  ["sex?", "sexta ?"],
  ["30 seg", "30 seg"],
  ["vou ter que sair", "vou ter que sair"],
  ["vinte e cinco de março", "25 de marco"],
  ["vinte e cinnco de março", "25 de marco"],
  ["10 de maoi", "10 de maio"],
  ["10 mais ou menos", "10 mais ou menos"],
  ["dia um", "dia 1"],
  ["25 dez", "25 dezembro"],
  ["dia 25 dez horas", "dia 25 10 horas"],
];

void test("abreviação, acento, erro de digitação e número por extenso viram a mesma palavra", () => {
  for (const [said, understood] of SAME) assert.equal(canonical(said), understood, said);
});

void test("palavra de verdade não é corrigida para uma data", () => {
  // Cada uma está a uma letra de "quinta", "segunda", "sexta", "manhã", "tarde" ou "março".
  for (const text of ["pinta", "quanta", "senta", "testa", "manha", "farde", "marca", "barco"]) {
    const [word] = wordsOf(text);
    assert.ok(!["quinta", "sexta", "tarde", "marco"].includes(word?.text ?? ""), text);
  }
});

void test("cada palavra guarda onde está na mensagem", () => {
  const text = "Oi 🙂 Pode ser QUINTA,   às 15h30?";
  for (const word of wordsOf(text)) {
    assert.ok(word.start < word.end && word.end <= text.length);
    assert.equal(text.slice(word.start, word.end).trim(), text.slice(word.start, word.end));
  }
  const thursday = wordsOf(text).find((word) => word.text === "quinta");
  assert.equal(text.slice(thursday?.start, thursday?.end), "QUINTA");
});

void test("nome que já existe em todo objeto não vira data nem quebra a leitura", () => {
  for (const text of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    assert.doesNotThrow(() => wordsOf(text), text);
  }
});

void test("a uma letra de distância: falta, sobra, troca e vizinhas invertidas", () => {
  for (const typed of ["amnha", "amannha", "amenha", "amahna"]) {
    assert.ok(isOneEditAway(typed, "amanha"), typed);
  }
  assert.ok(isOneEditAway("qiunta", "quinta"));
  assert.ok(!isOneEditAway("quarta", "quinta"));
  assert.ok(!isOneEditAway("sexta", "segunda"));
});
