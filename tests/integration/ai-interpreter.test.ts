import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAnthropicProvider } from "@/server/modules/ai/anthropic-provider";
import { createInterpreter, type InterpreterOptions } from "@/server/modules/ai/interpreter";
import { createOpenAiProvider } from "@/server/modules/ai/openai-provider";
import {
  AiProviderError,
  type AiProvider,
  type InterpretRequest,
  type RawInterpretation,
} from "@/server/modules/ai/provider";
import { receiveMessage } from "@/server/modules/conversations/receive";
import { interpretation, promptContext } from "../support/ai";
import { addMinutes, adminDb, createOpenBusiness, uniquePhone } from "../support/fixtures";
import { NOW } from "../support/scheduling";
import { startStubServer, type StubServer } from "../support/stub-server";

type Reply = Partial<RawInterpretation> | Error | "hang";

/** Um provedor que responde o combinado, na ordem. Depois da última, repete a última. */
function scripted(...replies: Reply[]) {
  const requests: InterpretRequest[] = [];
  const provider: AiProvider = {
    name: "fake",
    interpret(request, signal) {
      const reply = replies[Math.min(requests.length, replies.length - 1)];
      requests.push(request);
      if (reply instanceof Error) return Promise.reject(reply);
      if (reply === "hang") {
        return new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason as Error));
        });
      }
      const defaults = { text: null, stopReason: null, inputTokens: 1_000, outputTokens: 200 };
      return Promise.resolve({ ...defaults, ...reply });
    },
  };
  return { provider, requests };
}

const GOOD = { text: JSON.stringify(interpretation()) };
const down = () => new AiProviderError(503);

/** Uma conversa com uma mensagem à espera de interpretação. */
async function createQuestion(replies: Reply[], options: Partial<InterpreterOptions> = {}) {
  const { tenantId, channel } = await createOpenBusiness();
  const from = { phone: uniquePhone(), whatsappUserId: null };
  const inbound = {
    externalId: "m1",
    from,
    profileName: null,
    sentAt: NOW,
    quotedId: null,
    text: "Oi",
  };
  await receiveMessage({ id: channel.id, tenantId }, inbound, NOW);
  const message = await adminDb.message.findFirstOrThrow({ where: { tenantId } });
  const { provider, requests } = scripted(...replies);
  const interpret = createInterpreter({
    provider,
    model: "modelo-de-teste",
    promptVersion: "v1",
    retryWaitMs: 0,
    timeoutMs: 50,
    ...options,
  });
  const { conversationId, id: messageId } = message;
  const question = { tenantId, conversationId, messageId, context: promptContext(), now: NOW };
  return {
    ...question,
    requests,
    ask: (now = NOW) => interpret({ ...question, now }),
    runs: () => adminDb.aiRun.findMany({ where: { tenantId }, orderBy: { id: "asc" } }),
  };
}

describe("interpretar uma mensagem", () => {
  it("entendida: devolve a saída e registra modelo, prompt, tokens e custo", async () => {
    const prices = { inputPrice: 4, outputPrice: 20 };
    const { ask, runs, requests, conversationId, messageId } = await createQuestion([GOOD], prices);
    expect(await ask()).toEqual({ kind: "understood", interpretation: interpretation() });
    expect(requests).toMatchObject([
      { model: "modelo-de-teste", system: expect.stringContaining("JSON"), context: {} },
    ]);
    expect(await runs()).toMatchObject([
      {
        conversationId,
        messageId,
        provider: "fake",
        model: "modelo-de-teste",
        promptVersion: "v1",
        status: "succeeded",
        inputTokens: 1_000,
        outputTokens: 200,
        // 1.000 × US$ 4 + 200 × US$ 20, por milhão de tokens: US$ 0,008.
        estimatedCostMicros: 8_000,
        output: interpretation(),
        errorCode: null,
      },
    ]);
  });

  it("sem os preços, o custo fica em branco em vez de zero", async () => {
    const { ask, runs } = await createQuestion([GOOD]);
    await ask();
    expect(await runs()).toMatchObject([{ estimatedCostMicros: null }]);
  });

  it.each<[string, Reply, string]>([
    ["texto que não é JSON", { text: "Claro! Marquei para você." }, "not_json"],
    ["JSON fora do schema", { text: '{"intent":"book"}' }, "schema_mismatch"],
    ["recusa do modelo", { stopReason: "refusal" }, "refusal"],
    [
      "caractere nulo, que o banco não guarda",
      { text: JSON.stringify(interpretation({ draft_reply: "Oi\0" })) },
      "unstorable_character",
    ],
    [
      "meio emoji, que o banco também não guarda",
      { text: JSON.stringify(interpretation({ draft_reply: "Oi \ud83d" })) },
      "unstorable_character",
    ],
  ])("%s: registra, tenta de novo e aproveita a segunda", async (_, bad, errorCode) => {
    const { ask, runs } = await createQuestion([bad, GOOD]);
    expect(await ask()).toMatchObject({ kind: "understood" });
    expect(await runs()).toMatchObject([
      { status: "invalid_output", errorCode, output: null, outputTokens: 200 },
      { status: "succeeded" },
    ]);
  });

  it("inválida duas vezes: desiste, e nada do que ela disse é aproveitado", async () => {
    const { ask, runs } = await createQuestion([{ text: "{}" }]);
    expect(await ask()).toEqual({ kind: "invalid" });
    expect(await runs()).toMatchObject([{ output: null }, { output: null }]);
  });

  it("lenta: cada tentativa tem prazo, e a conversa não fica esperando", async () => {
    const { ask, runs } = await createQuestion(["hang"]);
    expect(await ask()).toEqual({ kind: "unavailable" });
    expect(await runs()).toMatchObject([{ status: "timeout" }, { status: "timeout" }]);
  });

  it("fora do ar por um instante: a segunda tentativa resolve", async () => {
    const { ask, runs } = await createQuestion([down(), GOOD]);
    expect(await ask()).toMatchObject({ kind: "understood" });
    expect(await runs()).toMatchObject([
      { status: "provider_error", errorCode: "http_503", inputTokens: null },
      { status: "succeeded" },
    ]);
  });

  it("chave recusada: insistir não adianta", async () => {
    const { ask, requests } = await createQuestion([new AiProviderError(401)]);
    expect(await ask()).toEqual({ kind: "unavailable" });
    expect(requests).toHaveLength(1);
  });

  it("depois de cinco falhas seguidas, para de chamar por um tempo", async () => {
    const { ask, requests } = await createQuestion([down()]);
    for (let time = 0; time < 5; time += 1) {
      expect(await ask()).toEqual({ kind: "unavailable" });
    }
    expect(requests).toHaveLength(5);
  });

  it("sessenta chamadas por conversa a cada 24 horas", async () => {
    const { ask, requests, tenantId, conversationId } = await createQuestion([GOOD]);
    await adminDb.aiRun.createMany({
      data: Array.from({ length: 60 }, () => ({
        tenantId,
        conversationId,
        provider: "fake",
        model: "x",
        promptVersion: "v1",
        status: "succeeded" as const,
        latencyMs: 1,
        createdAt: NOW,
      })),
    });
    expect(await ask(addMinutes(NOW, 24 * 60 - 1))).toEqual({ kind: "unavailable" });
    expect(requests).toEqual([]);
    expect(await ask(addMinutes(NOW, 24 * 60))).toMatchObject({ kind: "understood" });
  });
});

describe("um 200 que não é resposta", () => {
  let server: StubServer;
  beforeAll(async () => {
    server = await startStubServer();
  });
  afterAll(() => server.close());

  const adapters = { anthropic: createAnthropicProvider, openai: createOpenAiProvider };
  it.each(
    (["anthropic", "openai"] as const).flatMap((name) => [
      [name, "a página de um proxy", "<html>Volte mais tarde</html>"] as const,
      [name, "um corpo cortado no meio", { cut: '{"id":"msg_1","content":[{"ty' }] as const,
      [name, "outro JSON", { ok: true }] as const,
    ]),
  )("%s com %s: conta como fora do ar, sem derrubar a conversa", async (name, _, body) => {
    server.reset();
    for (let attempt = 0; attempt < 2; attempt += 1) server.reply(200, body);
    const provider = adapters[name]("chave-de-teste", server.url);
    const { ask, runs } = await createQuestion([], { provider, timeoutMs: 5_000 });
    expect(await ask()).toEqual({ kind: "unavailable" });
    expect(server.requests).toHaveLength(2);
    // O código é só o nome do erro: o resto dele pode citar o que o cliente escreveu.
    const failed = { status: "provider_error", errorCode: expect.stringMatching(/^\w+$/) };
    expect(await runs()).toMatchObject([failed, failed]);
  });
});
