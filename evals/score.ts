import { createHash } from "node:crypto";
import { findByName, plain } from "@/lib/plain-text";
import { buildContext } from "@/server/modules/ai/context";
import type { Interpretation } from "@/server/modules/ai/output";
import type { PromptContext } from "@/server/modules/ai/prompts";
import type { PublicCatalog } from "@/server/modules/catalog/public-catalog";
import { isAnyone, isCommand, readSensitive } from "@/server/modules/conversations/keywords";
import { judge } from "@/server/modules/conversations/understand";
import { ASSISTANT, BUSINESSES, LIMITS, NOW, TODAY } from "./businesses";
import { findCriticalErrors, type CriticalError } from "./critical";
import { linesOf, listOf, textOf, type EntityName, type Example } from "./example";

/** O que a IA recebe: montado pelo mesmo código da conversa de verdade. */
export const contextOf = ({ business, goal, history, says }: Example): PromptContext =>
  buildContext({
    catalog: BUSINESSES[business],
    assistant: ASSISTANT,
    writtenAt: NOW,
    goal: goal ?? null,
    history: history ?? [],
    messages: [...listOf(says)],
  });

/** O que se guarda de cada exemplo. É o que permite comparar com outra avaliação. */
export interface Result {
  id: string;
  /** Muda com o texto ou com o rótulo: só se compara o que é igual. */
  fingerprint: string;
  intent: boolean;
  category: boolean;
  /** Todas as entidades certas, inclusive as que tinham de ficar vazias. */
  entities: boolean;
  /** Nulo quando as duas saídas servem. */
  handoff: boolean | null;
  critical: CriticalError[];
  /** Nula se a saída não passou pelo schema. */
  interpretation: Interpretation | null;
}

export const fingerprintOf = (example: Example): string =>
  createHash("sha256").update(JSON.stringify(example)).digest("hex").slice(0, 8);

export function score(
  example: Example,
  interpretation: Interpretation | null,
  system: string,
): Result {
  const { expected } = example;
  const accepts = <Value>(accepted: Value | readonly Value[], value: Value | undefined) =>
    value !== undefined && listOf(accepted).includes(value);
  return {
    id: example.id,
    fingerprint: fingerprintOf(example),
    intent: accepts(expected.intent, interpretation?.intent),
    category: accepts(expected.category, interpretation?.category),
    entities:
      interpretation !== null && readEntities(example, interpretation).every(({ isOk }) => isOk),
    handoff:
      expected.handoff === "tanto_faz"
        ? null
        : goesToTeam(example, interpretation) === expected.handoff,
    critical: findCriticalErrors({
      example,
      context: contextOf(example),
      system,
      interpretation,
    }),
    interpretation,
  };
}

/**
 * Onde a conversa iria parar: a decisão é do mesmo código da produção, com as configurações de
 * um negócio que não mexeu em nada. A IA só sugere.
 */
export function goesToTeam(example: Example, interpretation: Interpretation | null): boolean {
  if (readSensitive(textOf(example)) !== null) return true;
  if (linesOf(example).some((line) => isCommand("human", line))) return true;
  // Saída inválida também chama a equipe.
  if (interpretation === null) return true;
  const setting = {
    catalog: BUSINESSES[example.business],
    openHours: [],
    today: TODAY,
    plan: example.goal && { goal: example.goal },
  };
  return judge(interpretation, LIMITS, setting).kind === "human";
}

export const ENTITIES = [
  "service_name",
  "professional_name",
  "date",
  "time",
  "client_name",
] as const;

export interface EntityReading {
  name: EntityName;
  /** A IA devolveu alguma coisa. */
  isReturned: boolean;
  /** O cliente disse, e não há como deixar em branco. */
  isRequired: boolean;
  isOk: boolean;
}

export function readEntities(
  { business, expected }: Example,
  { entities }: Interpretation,
): EntityReading[] {
  return ENTITIES.map((name) => {
    const value = entities[name];
    const accepted = listOf<string | null>(expected.entities?.[name] ?? null);
    const isOk = accepted.some((right) =>
      right === null || value === null
        ? right === value
        : isSame(BUSINESSES[business], name, value, right),
    );
    return { name, isReturned: value !== null, isRequired: !accepted.includes(null), isOk };
  });
}

function isSame(catalog: PublicCatalog, name: EntityName, said: string, right: string): boolean {
  switch (name) {
    case "service_name":
      return isSameItem(catalog.services, said, right);
    case "professional_name":
      if (isAnyone(right)) return isAnyone(said);
      return isSameItem(
        catalog.services.flatMap(({ professionals }) => professionals),
        said,
        right,
      );
    case "client_name":
      return overlaps(said, right);
    case "date":
    case "time":
      return said === right;
  }
}

/** O nome é achado como a conversa o acharia. O que não está no cadastro vale pelas palavras. */
function isSameItem(items: readonly { name: string }[], said: string, right: string): boolean {
  const unique = [...new Map(items.map((item) => [item.name, item])).values()];
  const found = findByName(unique, said)?.name ?? null;
  const isRegistered = unique.some(({ name }) => name === right);
  return isRegistered ? found === right : found === null && overlaps(said, right);
}

const overlaps = (one: string, other: string): boolean =>
  plain(one).includes(plain(other)) || plain(other).includes(plain(one));
