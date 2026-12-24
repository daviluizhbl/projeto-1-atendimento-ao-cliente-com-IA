import { describe, expect, it } from "vitest";
import { clip, findByName, plain, readName } from "./plain-text";

describe("plain", () => {
  it.each([
    ["Não, OBRIGADO!", "nao obrigado"],
    ["às 15:30h", "as 15:30h"],
    ["dia 25/12.", "dia 25/12"],
    ["horário: 9h", "horario 9h"],
    ["1️⃣", "1"],
    ["👍 Sim\n por  favor", "sim por favor"],
    ["😊", ""],
  ])("%s", (typed, expected) => {
    expect(plain(typed)).toBe(expected);
  });
});

describe("clip", () => {
  it.each([
    ["abc", "abc"],
    ["abcd", "abc"],
    ["ab😀", "ab"],
    ["a😀b", "a😀"],
  ])("%s com três posições vira %s", (text, expected) => {
    expect(clip(text, 3)).toBe(expected);
  });
});

describe("findByName", () => {
  const services = [
    { name: "Corte" },
    { name: "Corte + barba" },
    { name: "Corte infantil" },
    { name: "Barba terapia" },
    { name: "Hidratação" },
  ];

  it.each([
    ["corte", "Corte"],
    ["CORTE E BARBA", "Corte + barba"],
    ["quero um corte e barba amanhã", "Corte + barba"],
    ["hidratacao", "Hidratação"],
    ["terapia", "Barba terapia"],
    ["infantil", "Corte infantil"],
  ])("%s", (typed, expected) => {
    expect(findByName(services, typed)?.name).toBe(expected);
  });

  it.each(["barba", "manicure", "", "de"])("%s: na dúvida, nenhum", (typed) => {
    expect(findByName(services, typed)).toBeNull();
  });

  it.each([
    ["Quero corte, por favor", "Corte"],
    ["pode ser corte e barba", "Corte + barba"],
    ["terapia", "Barba terapia"],
  ])("%s: a frase toda é o nome", (typed, expected) => {
    expect(readName(services, typed)?.name).toBe(expected);
  });

  it.each(["não quero corte", "corte com o Rafael", "corte ou hidratação", "por favor", ""])(
    "%s: diz mais que um nome, ou não diz nenhum",
    (typed) => {
      expect(readName(services, typed)).toBeNull();
    },
  );
});
