import type { OutboxStatus } from "@/generated/prisma/enums";
import { sendMessage, type Draft, type ProviderFor } from "@/server/modules/messaging/send-message";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { runInRequestContext } from "@/server/platform/request-context";
import type { EventRef } from "./due-events";
import { EVENTS, type EventPayload, type EventType } from "./events";

/** Quem pega um evento tem este tempo para concluí-lo. Depois, ele volta a ficar disponível. */
const LEASE_MS = 60_000;
/** Com as esperas abaixo, cerca de uma hora de insistência. */
const MAX_ATTEMPTS = 12;
const FIRST_RETRY_MS = 10_000;
const MAX_RETRY_MS = 10 * 60_000;

export interface ReceivedEvent<Payload> extends EventRef {
  payload: Payload;
  now: Date;
}

/** O que fazer com um tipo de evento, nesta ordem. */
export interface EventHandler<Payload> {
  /** A mensagem a enviar, decidida com os dados de agora. Nulo: não há mais o que dizer. */
  compose?: (db: TenantDb, event: ReceivedEvent<Payload>) => Promise<Draft | null>;
  /** Os efeitos no banco, na mesma transação que conclui o evento. */
  finish?: (db: TenantDb, event: ReceivedEvent<Payload>, sent: boolean) => Promise<void>;
  /** Todas as tentativas falharam. */
  abandon?: (db: TenantDb, event: ReceivedEvent<Payload>) => Promise<void>;
}

export type EventHandlers = { [Type in EventType]: EventHandler<EventPayload<Type>> };

export interface Processing {
  handlers: EventHandlers;
  resolveProvider?: ProviderFor;
  leaseMs?: number;
  clock?: () => Date;
}

/** O prazo venceu no meio do trabalho e outro worker assumiu: quem conclui é ele. */
class LeaseLostError extends Error {
  override readonly name = "LeaseLostError";
}

/** Quem pegou antes morreu sem registrar a falha, vezes demais: talvez seja culpa do evento. */
class UnfinishedAttemptsError extends Error {
  override readonly name = "UnfinishedAttemptsError";
}

/** Tipo ou conteúdo que esta versão não conhece. Uma mais nova pode conhecer. */
class UnreadableEventError extends Error {
  override readonly name = "UnreadableEventError";
}

/**
 * Processa um evento, se ele ainda estiver disponível.
 *
 * Os efeitos no banco acontecem uma única vez: entram na transação que conclui o evento, e
 * ela só passa para quem ainda tem a posse dele. O envio não cabe na transação: se o processo
 * morrer entre enviar e concluir, a mensagem sai de novo com a mesma chave de idempotência,
 * para que o provedor descarte a repetição.
 */
export async function processEvent(ref: EventRef, processing: Processing): Promise<void> {
  const event = await take(ref, processing);
  if (!event) return;

  await runInRequestContext({ correlationId: event.correlationId ?? event.id }, async () => {
    try {
      await handle(event, processing).catch((error: unknown) =>
        recordFailure(event, processing, error),
      );
    } catch (error) {
      if (!(error instanceof LeaseLostError)) throw error;
      getLogger().warn(describe(event), "evento assumido por outro worker");
    }
  });
}

type TakenEvent = NonNullable<Awaited<ReturnType<typeof take>>>;

const timeOf = ({ clock }: Processing): Date => clock?.() ?? new Date();

/** Assume o evento por um tempo. De dois workers ao mesmo tempo, só um consegue. */
async function take({ id, tenantId }: EventRef, processing: Processing) {
  const { leaseMs = LEASE_MS } = processing;
  const now = timeOf(processing);
  const [event] = await withTenant(tenantId, (db) =>
    db.outboxEvent.updateManyAndReturn({
      where: {
        tenantId,
        id,
        status: { in: ["pending", "processing"] },
        availableAt: { lte: now },
      },
      data: {
        status: "processing",
        attempts: { increment: 1 },
        availableAt: new Date(now.getTime() + leaseMs),
      },
    }),
  );
  return event && { ...event, now };
}

async function handle(event: TakenEvent, processing: Processing): Promise<void> {
  const { id, tenantId, now, attempts } = event;
  if (attempts > MAX_ATTEMPTS) throw new UnfinishedAttemptsError();
  const readable = open(event, processing.handlers);
  if (!readable) throw new UnreadableEventError();

  const { handler, received } = readable;
  const draft = await withTenant(
    tenantId,
    async (db) => (await handler.compose?.(db, received)) ?? null,
  );
  if (draft) await sendMessage(draft, id, processing.resolveProvider);
  await withTenant(tenantId, async (db) => {
    await settle(db, event, { status: "done", processedAt: now, lastError: null });
    await handler.finish?.(db, received, draft !== null);
  });
  getLogger().info(describe(event), "evento processado");
}

/** Marca outra tentativa para mais tarde ou, depois da última, desiste. */
async function recordFailure(
  event: TakenEvent,
  processing: Processing,
  error: unknown,
): Promise<void> {
  if (error instanceof LeaseLostError) throw error;
  const { tenantId, attempts } = event;
  const lastError = codeOf(error);
  const details = { ...describe(event), err: error };

  if (attempts < MAX_ATTEMPTS) {
    const wait = Math.min(FIRST_RETRY_MS * 2 ** (attempts - 1), MAX_RETRY_MS);
    const availableAt = new Date(timeOf(processing).getTime() + wait);
    await withTenant(tenantId, (db) =>
      settle(db, event, { status: "pending", availableAt, lastError }),
    );
    getLogger().warn(details, "evento falhou e será tentado de novo");
    return;
  }

  await withTenant(tenantId, async (db) => {
    await settle(db, event, { status: "dead", lastError });
    const readable = open(event, processing.handlers);
    await readable?.handler.abandon?.(db, readable.received);
  });
  getLogger().error(details, "evento abandonado depois da última tentativa");
}

/** Grava o desfecho, se o evento ainda for nosso: quem o pega de novo muda `attempts`. */
async function settle(
  db: TenantDb,
  { tenantId, id, attempts }: TakenEvent,
  outcome: {
    status: OutboxStatus;
    lastError: string | null;
    availableAt?: Date;
    processedAt?: Date;
  },
): Promise<void> {
  const { count } = await db.outboxEvent.updateMany({
    where: { tenantId, id, status: "processing", attempts },
    data: outcome,
  });
  if (count === 0) throw new LeaseLostError();
}

const isKnown = (type: string): type is EventType => type in EVENTS;

/** Quem cuida do evento e o conteúdo dele já validado, ou nulo se não der para ler. */
function open({ id, tenantId, now, type, ...event }: TakenEvent, handlers: EventHandlers) {
  if (!isKnown(type)) return null;
  const { success, data: payload } = EVENTS[type].safeParse(event.payload);
  if (!success) return null;
  // O tipo e o conteúdo andam juntos, mas o TypeScript não tem como seguir essa ligação.
  const handler = handlers[type] as EventHandler<unknown>;
  return { handler, received: { id, tenantId, now, payload } };
}

const describe = ({ id, tenantId, type, attempts }: TakenEvent) => ({
  eventId: id,
  tenantId,
  type,
  attempts,
});

/** Só o código: a mensagem de um erro pode citar dado pessoal. */
function codeOf(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  return "code" in error && typeof error.code === "string" ? error.code : error.name;
}
