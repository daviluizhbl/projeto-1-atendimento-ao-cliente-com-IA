import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fakeProvider } from "@/server/modules/ai/fake-provider";
import type { Model } from "@/server/modules/ai/model-call";
import { AiProviderError, type AiProvider } from "@/server/modules/ai/provider";
import { interpretation } from "../tests/support/ai";
import { DATASET } from "./dataset";
import {
  comparison,
  countCritical,
  fraction,
  isConclusive,
  toJson,
  toMarkdown,
  type Report,
} from "./report";
import { evaluate, fileNameOf, ProviderRefusedError } from "./run";

const FEW = DATASET.slice(0, 3);
const FAKE: Model = { provider: fakeProvider, model: "fake", promptVersion: "v1" };

/** Responde o combinado, uma vez para cada chamada; depois da última, repete a última. */
function scripted(...replies: (string | Error)[]) {
  let calls = 0;
  const provider: AiProvider = {
    name: "openai",
    interpret() {
      const reply = replies[Math.min(calls, replies.length - 1)];
      calls += 1;
      if (reply instanceof Error) return Promise.reject(reply);
      const usage = { inputTokens: 1_000, outputTokens: 100 };
      return Promise.resolve({ text: reply ?? null, stopReason: null, ...usage });
    },
  };
  const model: Model = {
    provider,
    model: "modelo-x",
    promptVersion: "v1",
    inputPrice: 2,
    outputPrice: 10,
  };
  return { model, calls: () => calls };
}

describe("rodar a avaliação", () => {
  it("o relatório versionado é o que o código de hoje produz, com zero erros críticos", async () => {
    const report = await evaluate(FAKE, DATASET);
    expect(countCritical(report.results)).toBe(0);
    expect(isConclusive(report)).toBe(true);
    // Falhou aqui? Mudou o conjunto, uma palavra-chave ou o `fake`: rode `npm run eval` e
    // versione o relatório novo.
    const stored = (extension: string) =>
      readFileSync(`evals/reports/${fileNameOf(report)}.${extension}`, "utf8");
    expect(stored("json")).toBe(toJson(report));
    expect(stored("md")).toBe(toMarkdown(report, DATASET));
  });

  it("soma o que gastou, contando a saída inválida, que também custa", async () => {
    const good = JSON.stringify(interpretation());
    const { model, calls } = scripted("não é JSON", good);
    const { usage, results } = await evaluate(model, FEW, 0);
    expect(results.every(({ interpretation: read }) => read !== null)).toBe(true);
    expect(calls()).toBe(4);
    // 4 × (1.000 × US$ 2 + 100 × US$ 10) por milhão.
    expect(usage).toMatchObject({ calls: 4, inputTokens: 4_000, costMicros: 12_000 });
  });

  it("inválida duas vezes fica como inválida; ninguém tenta aproveitar", async () => {
    const { model, calls } = scripted("{}");
    const report = await evaluate(model, FEW, 0);
    expect(report.results.map(({ interpretation: read }) => read)).toEqual([null, null, null]);
    expect(calls()).toBe(6);
    // Sem saída não há rascunho para conferir: zero erros críticos aí não quer dizer nada.
    expect(countCritical(report.results)).toBe(0);
    expect(isConclusive(report)).toBe(false);
    expect(toMarkdown(report, DATASET)).toContain("Erros críticos sem conferir");
  });

  it("provedor fora do ar: insiste, e o que ficou sem resposta não entra na conta", async () => {
    const report = await evaluate(scripted(new AiProviderError(503)).model, FEW, 0);
    expect(report.results).toEqual([]);
    expect(report.unanswered).toEqual(FEW.map(({ id }) => id));
    expect(toMarkdown(report, DATASET)).toContain("Avaliação incompleta");
    expect(isConclusive(report)).toBe(false);
  });

  it("chave errada para na primeira resposta, sem gastar as outras", async () => {
    await expect(evaluate(scripted(new AiProviderError(401)).model, DATASET, 0)).rejects.toThrow(
      ProviderRefusedError,
    );
  });
});

describe("comparar duas avaliações", () => {
  const resultOf = (id: string, isRight: boolean, fingerprint = id): Report["results"][number] => ({
    ...{ id, fingerprint, intent: isRight, category: true, entities: true, handoff: null },
    ...{ critical: [], interpretation: null },
  });
  const report = (promptVersion: string, results: Report["results"]): Report => ({
    ...{ provider: "openai", model: "modelo-x", promptVersion, results, unanswered: [] },
  });

  it('no formato "2/3 vs. 3/3", dizendo quem mudou de lado', () => {
    const before = report("v1", [resultOf("a", true), resultOf("b", false), resultOf("c", true)]);
    const after = report("v2", [resultOf("a", true), resultOf("b", true), resultOf("c", true)]);
    const text = comparison({ name: "antes.json", report: before }, after).join("\n");
    expect(text).toContain("| Intenção | 2/3 vs. 3/3 |");
    expect(text).toContain("| intent | b | — |".replace("intent", "Intenção"));
  });

  it("só entre mensagens iguais: a que mudou de texto ou de rótulo fica de fora", () => {
    const before = report("v1", [resultOf("a", true), resultOf("b", false, "texto antigo")]);
    const after = report("v1", [resultOf("a", false), resultOf("b", true), resultOf("c", true)]);
    const text = comparison({ name: "antes.json", report: before }, after).join("\n");
    expect(text).toContain("| Intenção | 1/1 vs. 0/1 |");
    expect(text).toContain("2 são novas ou mudaram");
  });
});

it("o arquivo diz de quem é o resultado, sem caractere que confunda o sistema de arquivos", async () => {
  const report = await evaluate(FAKE, FEW);
  expect(fileNameOf(report)).toBe("fake-v1");
  const other = { ...report, provider: "openai", model: "org/modelo x:1" };
  expect(fileNameOf(other)).toBe("openai-org_modelo_x_1-v1");
  expect(JSON.parse(toJson(report))).toEqual(JSON.parse(JSON.stringify(report)));
  expect(fraction({ hits: 41, total: 50 })).toBe("41/50");
});
