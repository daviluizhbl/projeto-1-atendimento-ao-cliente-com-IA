import { setTimeout as sleep } from "node:timers/promises";
import { lockConversation } from "@/server/modules/conversations/open-conversation";
import type { Env } from "@/server/platform/config/env";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { createCircuitBreaker } from "./circuit-breaker";
import {
  callModel,
  costOf,
  isProviderFailure,
  MAX_ATTEMPTS,
  modelFromEnv,
  RETRY_WAIT_MS,
  type Model,
  type Run,
} from "./model-call";
import type { Interpretation } from "./output";
import type { PromptContext } from "./prompts";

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

export interface InterpreterOptions extends Model {
  retryWaitMs?: number;
  breaker?: ReturnType<typeof createCircuitBreaker>;
}

/** Nulo com a IA desligada: a conversa segue pelo menu. */
export function createInterpreterFromEnv(env: Env): Interpret | null {
  const model = modelFromEnv(env);
  return model && createInterpreter(model);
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
      const { run, isFinal } = await callModel(options, question.context);
      await record(options, question, run);

      const providerFailed = isProviderFailure(run);
      if (providerFailed) breaker.failed();
      else breaker.succeeded();
      if (run.output) return { kind: "understood", interpretation: run.output };
      outcome = { kind: providerFailed ? "unavailable" : "invalid" };
      if (isFinal) break;
    }
    return outcome;
  };
}

/** Fica registrada na hora: se o worker morrer adiante, a chamada já custou. */
async function record(options: InterpreterOptions, question: Question, run: Run): Promise<void> {
  const { tenantId, conversationId, messageId, now } = question;
  const { provider, model, promptVersion } = options;
  const { status, errorCode, latencyMs } = run;
  await withTenant(tenantId, async (db) => {
    const output = (await wasErased(db, question)) ? undefined : run.output;
    await db.aiRun.create({
      data: {
        ...run,
        output,
        tenantId,
        conversationId,
        messageId,
        provider: provider.name,
        model,
        promptVersion,
        estimatedCostMicros: costOf(options, run),
        createdAt: now,
      },
    });
  });
  const details = { tenantId, conversationId, provider: provider.name, status, latencyMs };
  if (status === "succeeded") getLogger().info(details, "mensagem interpretada pela IA");
  else getLogger().warn({ ...details, errorCode }, "a IA não interpretou a mensagem");
}

/**
 * Se apagaram os dados de quem escreveu enquanto a IA pensava. Quem apaga segura o cliente até o
 * fim: a trava espera por ele, e só então se lê como ficou.
 */
async function wasErased(db: TenantDb, { tenantId, conversationId }: Question): Promise<boolean> {
  const { customerId: id } = await lockConversation(db, tenantId, conversationId);
  const { anonymizedAt } = await db.customer.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: { anonymizedAt: true },
  });
  return anonymizedAt !== null;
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
