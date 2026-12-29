// O worker do AgendaIA, no relógio virtual: a mesma varredura do outbox, com as mesmas funções. O
// que muda é que aqui dá para matá-lo no pior instante e conferir a agenda entre um evento e outro.

import type { MessagingProvider } from "@/server/modules/messaging/provider";
import { findDueEvents, type EventRef } from "@/server/modules/outbox/due-events";
import { processEvent, type EventHandlers } from "@/server/modules/outbox/process-event";
import { cleanUp } from "@/server/modules/privacy/clean-up";
import type { Random } from "../../comum/sorteio.ts";
import type { Admin } from "./database.ts";
import { inPool } from "./pace.ts";
import type { Record as Log } from "./record.ts";
import { chance } from "./streams.ts";
import { DAY, SECOND, type Timeline } from "./timeline.ts";

const BATCH = 100;
/** Faz quem tem o evento perdê-lo, como se outro worker o tivesse assumido. */
const STOLEN = 1000;

export interface Processed extends EventRef {
  type: string;
  payload: unknown;
  status: string;
  attempts: number;
  lastError: string | null;
}

interface Setup {
  timeline: Timeline;
  random: Random;
  admin: Admin;
  log: Log;
  handlers: EventHandlers;
  provider: MessagingProvider;
  /** Quantos eventos trata ao mesmo tempo. */
  hands: number;
  /** O que já foi tratado, e em que tentativa: com dois workers, só um conta a história. */
  done: Set<string>;
  /** A chance de morrer no meio de um evento. */
  crash: number;
  /** Avisa que uma mensagem saiu e o worker morreu antes de anotar. */
  onCrash: (eventId: string) => void;
  /** Chamado depois de cada evento, antes do seguinte. */
  onProcessed: (event: Processed) => Promise<void>;
}

export class Worker {
  readonly #setup: Setup;
  readonly #handlers: EventHandlers;
  /** Os eventos em que ele morreu no meio. */
  readonly crashed = new Set<string>();
  #sweepAt: number | null = null;

  constructor(setup: Setup) {
    this.#setup = setup;
    this.#handlers = this.#withCrashes(setup.handlers);
  }

  /** Marca a varredura seguinte, se não houver outra mais cedo. */
  wakeAt(at: number): void {
    if (this.#sweepAt !== null && this.#sweepAt <= at) return;
    this.#sweepAt = at;
    this.#setup.timeline.at(at, "varredura", async () => {
      // Outra, mais cedo, já passou por aqui.
      if (this.#sweepAt !== at) return;
      this.#sweepAt = null;
      await this.#sweep();
    });
  }

  async #sweep(): Promise<void> {
    const { timeline, admin, hands } = this.#setup;
    for (;;) {
      const due = await findDueEvents(BATCH, new Date(timeline.now));
      if (due.length === 0) break;
      await inPool(await this.#inOrder(due), hands, (event) => this.#process(event));
    }
    const [next] = await admin.$queryRaw<{ at: Date | null }[]>`
      SELECT min(available_at) AS at FROM outbox_events WHERE status IN ('pending', 'processing')`;
    if (next?.at) this.wakeAt(Math.max(next.at.getTime(), timeline.now + SECOND));
  }

  /**
   * A varredura não diz qual vem primeiro entre os que vencem no mesmo instante, e o banco
   * escolhe. Aqui escolhe o ID, para a mesma semente dar sempre o mesmo mês.
   */
  async #inOrder(due: readonly EventRef[]): Promise<EventRef[]> {
    if (due.length === 1) return [...due];
    const rows = await this.#setup.admin.outboxEvent.findMany({
      where: { id: { in: due.map(({ id }) => id) } },
      orderBy: [{ availableAt: "asc" }, { id: "asc" }],
      select: { id: true, tenantId: true },
    });
    return rows;
  }

  async #process(ref: EventRef): Promise<void> {
    const { timeline, admin, log, provider, done, onProcessed } = this.#setup;
    await processEvent(ref, {
      handlers: this.#handlers,
      resolveProvider: () => ({
        name: provider.name,
        send: async (message, signal) => {
          const receipt = await provider.send(message, signal);
          // A chave da mensagem é o ID do evento.
          await this.#maybeDie(message.idempotencyKey);
          return receipt;
        },
      }),
      clock: () => new Date(timeline.now),
    });
    if (this.crashed.has(ref.id)) {
      // Quem o assumir depois encontra a contagem de antes.
      await admin.outboxEvent.updateMany({
        where: { id: ref.id, attempts: { gte: STOLEN } },
        data: { attempts: { decrement: STOLEN } },
      });
    }
    const event = await admin.outboxEvent.findUniqueOrThrow({ where: { id: ref.id } });
    const attempt = `${event.id} ${event.attempts}`;
    if (done.has(attempt)) return;
    done.add(attempt);
    log.count(`evento ${event.type}`);
    await onProcessed({ ...event, tenantId: ref.tenantId });
  }

  async #maybeDie(eventId: string): Promise<void> {
    const { admin, random, crash, onCrash, log } = this.#setup;
    if (this.crashed.has(eventId) || !chance(random, crash)) return;
    this.crashed.add(eventId);
    onCrash(eventId);
    log.count("falha: o worker morreu no meio");
    await admin.outboxEvent.updateMany({
      where: { id: eventId },
      data: { attempts: { increment: STOLEN } },
    });
  }

  /** Depois de decidir e gravar a resposta, e antes de dar o evento por concluído. */
  #withCrashes(handlers: EventHandlers): EventHandlers {
    const received = handlers["conversation.received"];
    const { work } = received;
    if (!work) return handlers;
    return {
      ...handlers,
      "conversation.received": {
        ...received,
        work: async (event) => {
          const save = await work(event);
          await this.#maybeDie(event.id);
          return save;
        },
      },
    };
  }
}

/** A limpeza diária do que venceu. */
export function keepTidy(timeline: Timeline): void {
  timeline.after(DAY, "limpeza", async () => {
    await cleanUp({ now: new Date(timeline.now), signal: new AbortController().signal });
    keepTidy(timeline);
  });
}
