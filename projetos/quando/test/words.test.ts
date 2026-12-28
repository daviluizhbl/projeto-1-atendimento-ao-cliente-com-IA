import assert from "node:assert/strict";
import { test } from "node:test";
import { readWhen } from "../src/index.ts";
import { isOneEditAway, wordsOf } from "../src/words.ts";

/** O que `wordsOf` entende de uma frase, em uma linha. */
const canonical = (text: string): string =>
  wordsOf(text)
    .map((word) => word.text)
    .join(" ");

/** Sem acento e em minúsculas. */
const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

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
  ["dia quinte", "dia 15"],
  ["dia tinta e um", "dia 31"],
  ["tinta e um corte", "tinta e um corte"],
];

void test("abreviação, acento, erro de digitação e número por extenso viram a mesma palavra", () => {
  for (const [said, understood] of SAME) assert.equal(canonical(said), understood, said);
});

void test("palavra de verdade não é corrigida para uma data", () => {
  // Cada uma está a uma letra de "quinta", "segunda", "sexta", "amanhã", "tarde", "março"…
  const words = [
    ...["pinta", "quanta", "senta", "testa", "manha", "farde", "marca", "barco", "seguida"],
    ...["segundo", "quarto", "quinto", "sabão", "apanha", "aranha", "caqui", "maneiro", "gosto"],
    ...["Amanda", "domínio", "aproxima", "madrugava"],
  ];
  for (const text of words) assert.equal(canonical(text), plain(text), text);
});

/** Os nomes mais comuns do Censo e os que já viraram data em uma versão anterior. */
const NAMES = [
  ...["Maria", "José", "Ana", "João", "Antônio", "Francisco", "Carlos", "Paulo", "Pedro", "Lucas"],
  ...["Luiz", "Marcos", "Gabriel", "Rafael", "Daniel", "Marcelo", "Bruno", "Eduardo", "Felipe"],
  ...["Raimundo", "Rodrigo", "Manoel", "Mateus", "André", "Fernando", "Fábio", "Leonardo"],
  ...["Francisca", "Antônia", "Adriana", "Juliana", "Márcia", "Fernanda", "Patrícia", "Aline"],
  ...["Sandra", "Camila", "Amanda", "Bruna", "Jéssica", "Letícia", "Júlia", "Luciana", "Vanessa"],
  ...["Mariana", "Gabriela", "Vera", "Vitória", "Larissa", "Cláudia", "Beatriz", "Rita", "Luana"],
  ...["Júlio", "Márcio", "Mário", "Matheus", "Augusto", "Abílio", "Marcondes", "Dora"],
  ...["Silva", "Santos", "Oliveira", "Souza", "Lima", "Pereira", "Costa", "Reis", "Maia", "Matos"],
];

void test("nome de gente ao lado da hora não vira data nem muda a leitura", () => {
  const now = { date: "2027-03-03", time: "09:00" };
  const read = (text: string) => {
    const { wanted, unwanted, current, doubts } = readWhen(text, { now });
    return { wanted, unwanted, current, doubts };
  };
  for (const name of NAMES.flatMap((one) => [one, one.toLowerCase(), plain(one)])) {
    assert.deepEqual(read(`sexta às 15h com a ${name}`), read("sexta às 15h"), name);
    assert.deepEqual(read(`sexta às 10 ${name}`), read("sexta às 10"), name);
    assert.deepEqual(read(`${name}, tem sexta às 15h30?`), read("tem sexta às 15h30?"), name);
    assert.deepEqual(read(`dia 10 ${name}`), read("dia 10"), name);
  }
  assert.deepEqual(read("sexta às 15h com o Domingos"), read("sexta às 15h"));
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
