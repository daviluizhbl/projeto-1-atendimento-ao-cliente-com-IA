import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  callModel,
  costOf,
  isProviderFailure,
  MAX_ATTEMPTS,
  modelFromEnv,
  type Model,
  type Run,
} from "@/server/modules/ai/model-call";
import { PROMPTS } from "@/server/modules/ai/prompts";
import { getEnv } from "@/server/platform/config/env";
import { DATASET } from "./dataset";
import type { Example } from "./example";
import { countCritical, toJson, toMarkdown, type Report, type Usage } from "./report";
import { contextOf, score } from "./score";

const FOLDER = fileURLToPath(new URL("./reports/", import.meta.url));
/** Mais que isto esbarra no limite de uso de uma conta nova. */
const PARALLEL = 4;
/** Aqui ninguém espera do outro lado: vale insistir mais do que na conversa. */
const MAX_FAILURES = 4;
const WAIT_MS = 2_000;

/** O provedor recusou de um jeito que tentar de novo não resolve: chave ou modelo errado. */
export class ProviderRefusedError extends Error {
  override readonly name = "ProviderRefusedError";
}

export async function evaluate(
  model: Model,
  examples: readonly Example[],
  waitMs = WAIT_MS,
): Promise<Report> {
  const runs: Run[] = [];
  const answers = await inParallel(examples, async (example) => {
    const run = await ask(model, example, waitMs, runs);
    if (isProviderFailure(run)) return { unanswered: example.id };
    return { result: score(example, run.output ?? null, PROMPTS[model.promptVersion]) };
  });
  return {
    provider: model.provider.name,
    model: model.model,
    promptVersion: model.promptVersion,
    usage: usageOf(model, runs),
    unanswered: answers.flatMap(({ unanswered }) => unanswered ?? []),
    results: answers.flatMap(({ result }) => result ?? []),
  };
}

/** Saída inválida se repete como na conversa. Provedor fora do ar, com mais paciência. */
async function ask(model: Model, example: Example, waitMs: number, runs: Run[]): Promise<Run> {
  const context = contextOf(example);
  for (let invalid = 0, failures = 0; ;) {
    const { run, isFinal } = await callModel(model, context);
    runs.push(run);
    if (run.output) return run;
    if (isProviderFailure(run)) {
      if (isFinal) {
        throw new ProviderRefusedError(
          `O provedor recusou a chamada (${run.errorCode}). Confira a chave e o AI_MODEL.`,
        );
      }
      failures += 1;
      if (failures > MAX_FAILURES) return run;
      await sleep(waitMs * 2 ** (failures - 1));
    } else {
      invalid += 1;
      if (invalid === MAX_ATTEMPTS) return run;
    }
  }
}

/** Na ordem dos itens, com alguns de cada vez. */
async function inParallel<Item, Answer>(
  items: readonly Item[],
  work: (item: Item) => Promise<Answer>,
): Promise<Answer[]> {
  const answers: Answer[] = [];
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) answers[index] = await work(item);
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return answers;
}

function usageOf(model: Model, runs: readonly Run[]): Usage | undefined {
  const sum = (pick: (run: Run) => number | undefined): number =>
    runs.reduce((total, run) => total + (pick(run) ?? 0), 0);
  const inputTokens = sum((run) => run.inputTokens);
  if (inputTokens === 0) return undefined;
  const latencies = runs.map(({ latencyMs }) => latencyMs).sort((a, b) => a - b);
  const isPriced = runs.some((run) => costOf(model, run) !== undefined);
  return {
    calls: runs.length,
    inputTokens,
    outputTokens: sum((run) => run.outputTokens),
    costMicros: isPriced ? sum((run) => costOf(model, run)) : null,
    medianLatencyMs: latencies[Math.floor(latencies.length / 2)] ?? 0,
  };
}

/** Um arquivo por provedor, modelo e prompt: avaliar de novo o mesmo troca o anterior. */
export const fileNameOf = ({ provider, model, promptVersion }: Report): string =>
  [...new Set([provider, model, promptVersion])].join("-").replace(/[^\w.-]+/g, "_");

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { compare: { type: "string" } } });
  const model = modelFromEnv(getEnv());
  if (!model) throw new Error("AI_PROVIDER=off: não há o que avaliar.");
  // Lida antes de gravar: pode ser o próprio arquivo que esta avaliação vai trocar.
  const baseline = values.compare && {
    name: values.compare,
    report: JSON.parse(readFileSync(values.compare, "utf8")) as Report,
  };

  console.log(`Avaliando ${DATASET.length} mensagens com ${model.provider.name}…`);
  const report = await evaluate(model, DATASET);
  const markdown = toMarkdown(report, DATASET, baseline || undefined);
  mkdirSync(FOLDER, { recursive: true });
  const path = `${FOLDER}${fileNameOf(report)}`;
  writeFileSync(`${path}.json`, toJson(report));
  writeFileSync(`${path}.md`, markdown);

  // O começo do relatório, até onde ele deixa de ser resumo.
  console.log(markdown.slice(0, markdown.indexOf("## Entidades")));
  console.log(`Relatório completo: ${path}.md`);
  const isIncomplete = report.unanswered.length > 0;
  if (countCritical(report.results) > 0 || isIncomplete) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
