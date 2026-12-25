import { setTimeout as sleep } from "node:timers/promises";
import type { AiRunStatus } from "@/generated/prisma/enums";
import type { Env } from "@/server/platform/config/env";
import { withTenant } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { createAnthropicProvider } from "./anthropic-provider";
import { createCircuitBreaker } from "./circuit-breaker";
import { fakeProvider } from "./fake-provider";
import { createOpenAiProvider } from "./openai-provider";
import { interpretationSchema, type Interpretation } from "./output";
import { PROMPTS, type PromptContext, type PromptVersion } from "./prompts";
import { AiProviderError, type AiProvider, type RawInterpretation } from "./provider";

/** Duas tentativas inteiras cabem no prazo que o worker tem para concluir o evento. */
const TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 2;
const RETRY_WAIT_MS = 500;
/** Uma pessoa conversando não chega a isto. Um robô do outro lado, sim, e cada chamada custa. */
const MAX_RUNS_PER_DAY = 60;
const DAY_MS = 24 * 60 * 60_000;

export interface Question {
  tenantId: string;
  conversationId: string;
  /** A mensagem do cliente que pediu a interpretação. */
  messageId: string;
  context: PromptContext;
  now: Date;
}

export type Outcome =
  | { kind: "understood"; interpretation: Interpretation }
  /** A IA respondeu, e nada do que disse é utilizável. */
  | { kind: "invalid" }
  /** A IA está fora do ar, lenta demais ou no limite de uso. */
  | { kind: "unavailable" };

export type Interpret = (question: Question) => Promise<Outcome>;

export interface InterpreterOptions {
  provider: AiProvider;
  model: string;
  promptVersion: PromptVersion;
  /** Dólares por milhão de tokens, que é o mesmo que milionésimos de dólar por token. */
  inputPrice?: number;
  outputPrice?: number;
  timeoutMs?: number;
  retryWaitMs?: number;
  breaker?: ReturnType<typeof createCircuitBreaker>;
}

/** Uma chamada, como fica em `ai_runs`. */
interface Run {
  status: AiRunStatus;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  output?: Interpretation;
  errorCode?: string;
}

/** Nulo com a IA desligada: a conversa segue pelo menu. */
export function createInterpreterFromEnv(env: Env): Interpret | null {
  const provider = providerOf(env);
  return (
    provider &&
    createInterpreter({
      provider,
      model: env.AI_MODEL ?? provider.name,
      promptVersion: env.AI_PROMPT_VERSION,
      inputPrice: env.AI_INPUT_PRICE_PER_MTOK,
      outputPrice: env.AI_OUTPUT_PRICE_PER_MTOK,
    })
  );
}

function providerOf({ AI_PROVIDER, ANTHROPIC_API_KEY, OPENAI_API_KEY }: Env): AiProvider | null {
  switch (AI_PROVIDER) {
    case "off":
      return null;
    case "fake":
      return fakeProvider;
    case "anthropic":
      return createAnthropicProvider(ANTHROPIC_API_KEY ?? "");
    case "openai":
      return createOpenAiProvider(OPENAI_API_KEY ?? "");
  }
}

/**
 * Pergunta à IA o que o cliente quis dizer. Nunca lança por culpa dela: fora do ar, lenta ou
 * confusa são respostas previstas, e quem chama tem o que fazer com cada uma.
 */
export function createInterpreter(options: InterpreterOptions): Interpret {
  const { breaker = createCircuitBreaker(), retryWaitMs = RETRY_WAIT_MS } = options;

  return async (question) => {
    if (await isOverLimit(question)) return { kind: "unavailable" };
    let outcome: Outcome = { kind: "unavailable" };
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !breaker.isOpen(); attempt += 1) {
      // O sorteio evita que todas as conversas voltem a chamar no mesmo instante.
      if (attempt > 1) await sleep(retryWaitMs * (1 + Math.random()));
      const { run, isFinal } = await callOnce(options, question);
      await record(options, question, run);

      const providerFailed = run.status === "timeout" || run.status === "provider_error";
      if (providerFailed) breaker.failed();
      else breaker.succeeded();
      if (run.output) return { kind: "understood", interpretation: run.output };
      outcome = { kind: providerFailed ? "unavailable" : "invalid" };
      if (isFinal) break;
    }
    return outcome;
  };
}

/** `isFinal`: repetir a mesma chamada agora não mudaria nada. */
async function callOnce(
  { provider, model, promptVersion, timeoutMs = TIMEOUT_MS }: InterpreterOptions,
  { context }: Question,
): Promise<{ run: Run; isFinal: boolean }> {
  const signal = AbortSignal.timeout(timeoutMs);
  const startedAt = performance.now();
  const latency = () => Math.round(performance.now() - startedAt);
  try {
    const request = { model, system: PROMPTS[promptVersion], context };
    const raw = await provider.interpret(request, signal);
    const { inputTokens, outputTokens } = raw;
    const run = { ...read(raw), latencyMs: latency(), inputTokens, outputTokens };
    return { run, isFinal: false };
  } catch (error) {
    if (signal.aborted) {
      return { run: { status: "timeout", latencyMs: latency() }, isFinal: false };
    }
    // Página de proxy ou corpo cortado: o SDK não os embrulha, e a mensagem pode citar o texto.
    const { code: errorCode, isTemporary } =
      error instanceof AiProviderError ? error : { code: nameOf(error), isTemporary: true };
    return {
      run: { status: "provider_error", latencyMs: latency(), errorCode },
      isFinal: !isTemporary,
    };
  }
}

const nameOf = (error: unknown): string => (error instanceof Error ? error.name : "unknown");

/** O caractere nulo e meio emoji, como o JSON os escreve. O Postgres recusa os dois. */
const UNSTORABLE = /\\u(?:0000|d[89a-f][0-9a-f]{2})/;

/** A única porta de entrada do que a IA diz: passa inteiro pelo schema ou não passa. */
function read({
  text,
  stopReason,
}: RawInterpretation): Pick<Run, "status" | "output" | "errorCode"> {
  if (text === null) return { status: "invalid_output", errorCode: stopReason ?? "empty" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: "invalid_output", errorCode: "not_json" };
  }
  if (UNSTORABLE.test(JSON.stringify(parsed))) {
    return { status: "invalid_output", errorCode: "unstorable_character" };
  }
  const { success, data } = interpretationSchema.safeParse(parsed);
  return success
    ? { status: "succeeded", output: data }
    : { status: "invalid_output", errorCode: "schema_mismatch" };
}

/** Fica registrada na hora: se o worker morrer adiante, a chamada já custou. */
async function record(
  { provider, model, promptVersion, inputPrice, outputPrice }: InterpreterOptions,
  { tenantId, conversationId, messageId, now }: Question,
  run: Run,
): Promise<void> {
  const { inputTokens, outputTokens, status, errorCode, latencyMs } = run;
  const isPriced = inputPrice !== undefined && outputPrice !== undefined;
  const estimatedCostMicros =
    isPriced && inputTokens !== undefined && outputTokens !== undefined
      ? Math.round(inputTokens * inputPrice + outputTokens * outputPrice)
      : undefined;
  await withTenant(tenantId, (db) =>
    db.aiRun.create({
      data: {
        ...run,
        tenantId,
        conversationId,
        messageId,
        provider: provider.name,
        model,
        promptVersion,
        estimatedCostMicros,
        createdAt: now,
      },
    }),
  );
  const details = { tenantId, conversationId, provider: provider.name, status, latencyMs };
  if (status === "succeeded") getLogger().info(details, "mensagem interpretada pela IA");
  else getLogger().warn({ ...details, errorCode }, "a IA não interpretou a mensagem");
}

async function isOverLimit({ tenantId, conversationId, now }: Question): Promise<boolean> {
  const runs = await withTenant(tenantId, (db) =>
    db.aiRun.count({
      where: { tenantId, conversationId, createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
    }),
  );
  if (runs < MAX_RUNS_PER_DAY) return false;
  getLogger().warn({ tenantId, conversationId }, "limite diário da IA nesta conversa");
  return true;
}
