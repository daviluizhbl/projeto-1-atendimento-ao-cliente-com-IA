import { setTimeout as sleep } from "node:timers/promises";
import { isNotConnectionError, Queue, Worker } from "bullmq";
import { createInterpreterFromEnv } from "@/server/modules/ai/interpreter";
import { findDueEvents, type EventRef } from "@/server/modules/outbox/due-events";
import { processEvent, type Processing } from "@/server/modules/outbox/process-event";
import { cleanUp } from "@/server/modules/privacy/clean-up";
import { getEnv } from "@/server/platform/config/env";
import { getLogger } from "@/server/platform/logging/logger";
import { createConsumerRedis, createRedis } from "@/server/platform/redis";
import { createHandlers } from "./handlers";

const QUEUE = "outbox";
/** Uma consulta barata por um índice só do que falta: um segundo a mais ninguém percebe. */
const SWEEP_MS = 1_000;
/** O que vence é contado em dias: uma hora a mais ninguém percebe. */
const CLEAN_UP_MS = 60 * 60_000;
const BATCH = 100;
/** Quase todo o tempo é espera, da IA ou do WhatsApp: uma conversa lenta não segura as outras. */
const CONCURRENCY = 10;
/** Sem notícia de quem pegou um job por este tempo, o BullMQ o devolve à fila. */
const LOCK_MS = 30_000;

export interface WorkerOptions extends Partial<Processing> {
  sweepMs?: number;
  cleanUpMs?: number;
  lockMs?: number;
  /** Depois de cada varredura que deu certo. */
  onSweep?: () => void;
}

export interface RunningWorker {
  /** Para de pegar trabalho novo e espera terminar o que já começou. */
  stop(): Promise<void>;
}

/**
 * Leva os eventos do outbox até quem os processa e, de hora em hora, apaga o que venceu.
 *
 * O Postgres é a única fonte da verdade. A fila só distribui o trabalho entre os workers:
 * perdê-la inteira não perde evento, porque a varredura seguinte a preenche de novo.
 */
export function startWorker(options: WorkerOptions = {}): RunningWorker {
  const {
    sweepMs = SWEEP_MS,
    cleanUpMs = CLEAN_UP_MS,
    lockMs = LOCK_MS,
    onSweep,
    ...overrides
  } = options;
  const env = getEnv();
  const { REDIS_URL } = env;
  const handlers = createHandlers(createInterpreterFromEnv(env));
  const processing: Processing = { handlers, ...overrides };
  const producer = createRedis(REDIS_URL);
  const consumer = createConsumerRedis(REDIS_URL);

  const queue = new Queue<EventRef>(QUEUE, { connection: producer });
  const worker = new Worker<EventRef>(QUEUE, ({ data }) => processEvent(data, processing), {
    connection: consumer,
    concurrency: CONCURRENCY,
    lockDuration: lockMs,
    stalledInterval: lockMs,
  });
  // Sem ouvinte de "error", uma queda do Redis encerraria o processo. Dela a própria conexão
  // já dá notícia.
  const warn = (error: Error) => {
    if (isNotConnectionError(error)) getLogger().warn({ err: error }, "falha na fila");
  };
  queue.on("error", warn);
  worker.on("error", warn);
  worker.on("failed", (job, error) =>
    getLogger().error({ eventId: job?.id, err: error }, "não foi possível processar o evento"),
  );

  const stopping = new AbortController();
  const { signal } = stopping;
  // Banco ou Redis fora: os eventos continuam no outbox, e a próxima volta tenta de novo.
  const sweep = async () => {
    await enqueueDueEvents(queue);
    onSweep?.();
  };
  const sweeping = repeat(sweep, {
    everyMs: sweepMs,
    signal,
    problem: "varredura do outbox falhou",
  });
  const cleaning = repeat(() => cleanUp({ signal }), {
    everyMs: cleanUpMs,
    signal,
    problem: "a limpeza do que venceu falhou",
  });
  return {
    async stop() {
      stopping.abort();
      // Sem o Redis, o BullMQ só fecharia quando ele voltasse. O que ficar no meio é retomado
      // quando o prazo do evento vencer.
      await worker.close(consumer.status !== "ready");
      // Desconectar também liberta uma varredura que esteja esperando o Redis voltar.
      producer.disconnect();
      consumer.disconnect();
      await Promise.all([sweeping, cleaning]);
    },
  };
}

interface Repetition {
  everyMs: number;
  signal: AbortSignal;
  /** O que dizer no log se uma volta falhar. A próxima acontece do mesmo jeito. */
  problem: string;
}

async function repeat(
  work: () => Promise<void>,
  { everyMs, signal, problem }: Repetition,
): Promise<void> {
  while (!signal.aborted) {
    try {
      await work();
    } catch (error) {
      if (!signal.aborted) getLogger().error({ err: error }, problem);
    }
    await sleep(everyMs, undefined, { signal }).catch(() => undefined);
  }
}

async function enqueueDueEvents(queue: Queue<EventRef>): Promise<void> {
  const due = await findDueEvents(BATCH);
  if (due.length === 0) return;
  await queue.addBulk(
    due.map((event) => ({
      name: "event",
      data: event,
      // O ID do evento é o do job: enquanto ele estiver na fila, as próximas varreduras não o
      // repetem. Ao terminar, mesmo mal, ele precisa sair dela: ficando, uma nova tentativa
      // seria ignorada. Quem conta as tentativas é o outbox, não o BullMQ.
      opts: { jobId: event.id, removeOnComplete: true, removeOnFail: true },
    })),
  );
}
