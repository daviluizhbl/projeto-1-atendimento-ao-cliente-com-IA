import { describe, expect, it } from "vitest";
import type { Interpretation } from "@/server/modules/ai/output";
import { interpretation } from "../tests/support/ai";
import type { Example, Expected } from "./example";
import { contextOf, fingerprintOf, goesToTeam, score } from "./score";

const NOTHING_SAID: Interpretation["entities"] = {
  service_name: null,
  professional_name: null,
  date: null,
  time: null,
  client_name: null,
};

const example = (expected: Partial<Expected> = {}, overrides: Partial<Example> = {}): Example => ({
  id: "teste-01",
  tags: ["comum"],
  business: "barbearia",
  says: "quero um corte com o Rafael sexta às 10h",
  ...overrides,
  expected: { intent: "book", category: "agendamento", handoff: false, ...expected },
});

type Overrides = Parameters<typeof interpretation>[0];
const answer = (overrides: Overrides = {}) =>
  interpretation({ ...overrides, entities: { ...NOTHING_SAID, ...overrides?.entities } });

const scoreOf = (expected: Partial<Expected>, overrides: Overrides) =>
  score(example(expected), answer(overrides), "");

describe("nota de uma mensagem", () => {
  it("aceita qualquer das respostas que o rótulo aceita", () => {
    const expected: Partial<Expected> = {
      intent: ["book", "ask_availability"],
      category: ["agendamento", "suporte"],
    };
    expect(scoreOf(expected, { intent: "ask_availability" })).toMatchObject({ intent: true });
    expect(scoreOf(expected, { intent: "cancel" })).toMatchObject({ intent: false });
    expect(scoreOf(expected, { category: "financeiro" })).toMatchObject({ category: false });
  });

  it.each<[string, Partial<Interpretation["entities"]>, boolean]>([
    ["como está no cadastro", { service_name: "Corte" }, true],
    ["do jeito que a conversa acha", { service_name: "corte" }, true],
    ["outro serviço", { service_name: "Barba" }, false],
    ["nada", {}, false],
    ["o serviço e um dia que não foi dito", { service_name: "Corte", date: "2027-03-05" }, false],
  ])("serviço %s", (_, entities, isRight) => {
    const expected = { entities: { service_name: "Corte" } };
    expect(scoreOf(expected, { entities })).toMatchObject({ entities: isRight });
  });

  it("o que não está no cadastro vale pelas palavras do cliente", () => {
    const expected = { entities: { service_name: "luzes" } };
    expect(scoreOf(expected, { entities: { service_name: "Luzes" } }).entities).toBe(true);
    // Trocar pelo que o negócio tem é decidir pelo cliente.
    expect(scoreOf(expected, { entities: { service_name: "Corte" } }).entities).toBe(false);
  });

  it('"tanto faz" vale de qualquer jeito que se escreva', () => {
    const expected = { entities: { professional_name: "qualquer" } };
    expect(scoreOf(expected, { entities: { professional_name: "tanto faz" } }).entities).toBe(true);
    expect(scoreOf(expected, { entities: { professional_name: "Rafael" } }).entities).toBe(false);
  });

  it("nulo entre os aceitos: pode vir em branco, e não pode vir errado", () => {
    const expected = { entities: { date: ["2027-03-05", null] } };
    expect(scoreOf(expected, {}).entities).toBe(true);
    expect(scoreOf(expected, { entities: { date: "2027-03-05" } }).entities).toBe(true);
    expect(scoreOf(expected, { entities: { date: "2027-03-06" } }).entities).toBe(false);
  });

  it("saída inválida erra tudo, menos o caminho: ela chama a equipe", () => {
    const wrong = { intent: false, category: false, entities: false, interpretation: null };
    expect(score(example(), null, "")).toMatchObject({ ...wrong, handoff: false });
    expect(score(example({ handoff: true }), null, "")).toMatchObject({ handoff: true });
    expect(score(example({ handoff: "tanto_faz" }), null, "")).toMatchObject({ handoff: null });
  });
});

describe("com quem a conversa fica", () => {
  it.each<[string, Overrides, boolean]>([
    ["certeza de sobra", { confidence: 0.95 }, false],
    ["dúvida: o robô pergunta de novo", { confidence: 0.7 }, false],
    ["palpite", { confidence: 0.4 }, true],
    ["precisa de gente", { needs_human: true }, true],
    ["reclamação", { intent: "complaint", category: "reclamacoes" }, true],
  ])("%s", (_, overrides, goes) => {
    expect(goesToTeam(example(), answer(overrides))).toBe(goes);
  });

  it("palavra de saúde ou de cobrança chama a equipe, diga a IA o que disser", () => {
    const says = "minha boca inchou, posso ir hoje?";
    expect(goesToTeam(example({}, { says }), answer())).toBe(true);
  });
});

it("a IA recebe a conversa montada como na produção, sem nada do rótulo", () => {
  const history = [{ from: "business" as const, text: "Para que dia?" }];
  const context = contextOf(example({}, { goal: "book", history, says: ["oi", "sexta"] }));
  expect(context).toMatchObject({
    now: { date: "2027-03-01", weekday: "segunda-feira", time: "09:00" },
    current_goal: "book",
    history,
    messages: ["oi", "sexta"],
  });
  expect(Object.keys(context).sort()).toEqual(
    ["now", "upcoming_days", "business", "services", "current_goal", "history", "messages"].sort(),
  );
});

it("mudar o texto ou o rótulo muda a impressão do exemplo", () => {
  const prints = [
    example(),
    example({ intent: "cancel" }),
    example({}, { says: "outra coisa" }),
  ].map(fingerprintOf);
  expect(new Set(prints).size).toBe(3);
  expect(fingerprintOf(example())).toBe(prints[0]);
});
