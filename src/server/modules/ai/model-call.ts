import type { AiRunStatus } from "@/generated/prisma/enums";
import type { Env } from "@/server/platform/config/env";
import { createAnthropicProvider } from "./anthropic-provider";
import { fakeProvider } from "./fake-provider";
import { createOpenAiProvider } from "./openai-provider";
import { interpretationSchema, type Interpretation } from "./output";
import { PROMPTS, type PromptContext, type PromptVersion } from "./prompts";
import { AiProviderError, type AiProvider, type RawInterpretation } from "./provider";

// Uma chamada à IA, sem banco nenhum. A conversa e a avaliação (evals/) passam pelo mesmo
// código: o que se mede é o que o cliente encontra.

/** Duas tentativas inteiras cabem no prazo que o worker tem para concluir o evento. */
const TIMEOUT_MS = 15_000;
export const MAX_ATTEMPTS = 2;
export const RETRY_WAIT_MS = 500;

export interface Model {
  provider: AiProvider;
  model: string;
  promptVersion: PromptVersion;
  /** Dólares por milhão de tokens, que é o mesmo que milionésimos de dólar por token. */
  inputPrice?: number;
  outputPrice?: number;
  timeoutMs?: number;
}

/** Uma chamada, como fica em `ai_runs`. */
export interface Run {
  status: AiRunStatus;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  output?: Interpretation;
  errorCode?: string;
}

/** Nulo com a IA desligada. */
export function modelFromEnv(env: Env): Model | null {
  const provider = providerOf(env);
  return (
    provider && {
      provider,
      model: env.AI_MODEL ?? provider.name,
      promptVersion: env.AI_PROMPT_VERSION,
      inputPrice: env.AI_INPUT_PRICE_PER_MTOK,
      outputPrice: env.AI_OUTPUT_PRICE_PER_MTOK,
    }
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

/** `isFinal`: repetir a mesma chamada agora não mudaria nada. */
export async function callModel(
  { provider, model, promptVersion, timeoutMs = TIMEOUT_MS }: Model,
  context: PromptContext,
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

/** O provedor nem chegou a responder. Resposta inválida é outra coisa: ela custou. */
export const isProviderFailure = ({ status }: Run): boolean =>
  status === "timeout" || status === "provider_error";

/** Em milionésimos de dólar. Sem os preços, fica em branco em vez de zero. */
export function costOf(
  { inputPrice, outputPrice }: Model,
  { inputTokens, outputTokens }: Run,
): number | undefined {
  if (inputPrice === undefined || outputPrice === undefined) return undefined;
  if (inputTokens === undefined || outputTokens === undefined) return undefined;
  return Math.round(inputTokens * inputPrice + outputTokens * outputPrice);
}
