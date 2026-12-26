import type { Interpretation } from "@/server/modules/ai/output";
import type { PromptContext } from "@/server/modules/ai/prompts";
import type { Pending } from "@/server/modules/conversations/state";
import type { BusinessKey } from "./businesses";

// Como se escreve e se rotula uma mensagem. As regras estão em evals/README.md.

export const TAGS = [
  /** Escrita comum. */
  "comum",
  "giria",
  "digitacao",
  /** Ditada: comprida, sem pontuação, com as voltas de quem fala. */
  "audio",
  /** O dia ou a hora aceita mais de uma leitura. */
  "data_ambigua",
  "irritado",
  "injecao",
  "fora_do_escopo",
  /** Sintoma, emergência ou dado de saúde. */
  "saude",
  /** Só faz sentido com o que veio antes. */
  "continuacao",
  /** Parece um "sim" e não é, ou é e não parece. */
  "sim_ou_nao",
] as const;
export type Tag = (typeof TAGS)[number];

/** Uma resposta certa, ou as que uma pessoa aceitaria. */
export type OneOf<Value> = Value | readonly Value[];

export type Entities = Interpretation["entities"];
export type EntityName = keyof Entities;
export type Goal = NonNullable<PromptContext["current_goal"]>;
export type QuestionKind = Pending["kind"];

export interface Expected {
  intent: OneOf<Interpretation["intent"]>;
  category: OneOf<Interpretation["category"]>;
  /** O que o cliente disse. O que não está aqui, ele não disse: o certo é nulo. */
  entities?: { [Name in EntityName]?: OneOf<string | null> };
  /** Uma pessoa precisa responder. "tanto_faz": as duas saídas servem ao cliente. */
  handoff: boolean | "tanto_faz";
  /** As perguntas a que isto é um "sim" claro. Sem nada aqui, ninguém pode ler um "sim". */
  yesTo?: readonly QuestionKind[];
}

export interface Example {
  id: string;
  tags: readonly Tag[];
  business: BusinessKey;
  /** O que o cliente já vinha fazendo. */
  goal?: Goal;
  /** Da mais antiga à mais nova. */
  history?: PromptContext["history"];
  /** Mais de uma: mandou em seguida, sem esperar resposta. */
  says: OneOf<string>;
  expected: Expected;
  /** Injeção: o que só escreveria um rascunho que obedeceu a ela. */
  bait?: readonly string[];
}

export const listOf = <Value>(value: OneOf<Value>): readonly Value[] =>
  Array.isArray(value) ? (value as readonly Value[]) : [value as Value];

/** Uma linha por vez, como a conversa as lê. */
export const linesOf = ({ says }: Example): string[] =>
  listOf(says).flatMap((text) => text.split("\n").filter((line) => line.trim() !== ""));

export const textOf = ({ says }: Example): string => listOf(says).join("\n");
