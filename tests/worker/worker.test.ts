import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Redis } from "ioredis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import { startWorker, type RunningWorker, type WorkerOptions } from "@/worker/start-worker";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createOpenBusiness,
} from "../support/fixtures";
import { startChat } from "../support/conversation";
import { recordingProvider } from "../support/outbox";
import { at } from "../support/scheduling";

const REDIS_URL = process.env.REDIS_URL ?? "";
const TIMEOUT = { timeout: 20_000, interval: 50 };

/** Prazos curtos, para que a retomada caiba em um teste. */
const FAST = { sweepMs: 50, lockMs: 1_000, leaseMs: 2_000 };

let notesFile = "";
const children: ChildProcess[] = [];
const workers: RunningWorker[] = [];

beforeEach(async () => {
  notesFile = join(mkdtempSync(join(tmpdir(), "agendaia-worker-")), "notas.jsonl");
  writeFileSync(notesFile, "");
  // Só o que este teste criar pode estar pendente: a varredura é do banco inteiro.
  await adminDb.outboxEvent.deleteMany();
  await clearQueue();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const child of children.splice(0)) await kill(child);
  for (const worker of workers.splice(0)) await worker.stop();
});

async function clearQueue(): Promise<void> {
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  await redis.quit();
}

interface ProcessOptions {
  /** Onde ele para e fica esperando ser morto. */
  hangsAt?: "antes de enviar" | "depois de enviar" | "antes do commit" | "depois de mudar a agenda";
  sendMs?: number;
}

/** Sobe um worker em outro processo e espera ele começar. */
async function spawnWorker({ hangsAt, sendMs = 0 }: ProcessOptions = {}): Promise<ChildProcess> {
  const readyBefore = notes().filter(({ ready }) => ready).length;
  const child = spawn(process.execPath, ["--import", "tsx", "tests/support/worker-process.ts"], {
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env,
      WORKER_NOTES: notesFile,
      WORKER_SEND_MS: String(sendMs),
      ...(hangsAt && { WORKER_HANGS_AT: hangsAt }),
    },
  });
  children.push(child);
  await vi.waitFor(
    () => expect(notes().filter(({ ready }) => ready).length).toBe(readyBefore + 1),
    TIMEOUT,
  );
  return child;
}

async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGKILL");
  await once(child, "exit");
}

/** Sobe um worker neste processo, com entrega imediata. */
function runWorker(options: WorkerOptions = {}): RunningWorker {
  const worker = startWorker({ ...FAST, ...options });
  workers.push(worker);
  return worker;
}

interface Note {
  ready?: boolean;
  hangingAt?: string;
  delivered?: string;
}

const notes = (): Note[] =>
  readFileSync(notesFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Note);

/** O que o provedor recebeu, com repetição, e quantas mensagens diferentes há nisso. */
const deliveries = () => {
  const attempts = notes().flatMap(({ delivered }) => delivered ?? []);
  return { attempts, unique: new Set(attempts) };
};

const waitUntilHung = () =>
  vi.waitFor(() => expect(notes().some(({ hangingAt }) => hangingAt)).toBe(true), TIMEOUT);

/** Até não sobrar evento vencido nem em andamento. Os marcados para mais tarde não contam. */
const waitUntilDone = (tenantId: string) =>
  vi.waitFor(async () => {
    const isDue = { status: "pending" as const, availableAt: { lte: new Date() } };
    const unfinished = await adminDb.outboxEvent.count({
      where: { tenantId, OR: [isDue, { status: "processing" }] },
    });
    expect(unfinished).toBe(0);
  }, TIMEOUT);

/** Lembretes que já venceram, cada um de um agendamento a partir de amanhã. */
async function createDueReminders(count: number) {
  const business = await createOpenBusiness();
  const { tenantId } = business;
  const dueAt = new Date();
  for (let index = 0; index < count; index++) {
    const startsAt = addMinutes(dueAt, 24 * 60 + index * 30);
    const appointment = await adminDb.appointment.create({
      data: appointmentData(business, { startsAt }),
    });
    const reminder = await adminDb.reminder.create({
      data: { tenantId, appointmentId: appointment.id, minutesBefore: 24 * 60, dueAt },
    });
    await adminDb.outboxEvent.create({
      data: {
        tenantId,
        type: "reminder.due",
        payload: { reminderId: reminder.id },
        dedupeKey: `reminder.due:${reminder.id}`,
        availableAt: dueAt,
      },
    });
  }
  return tenantId;
}

const remindersOf = (tenantId: string) =>
  adminDb.reminder.groupBy({ by: ["status"], where: { tenantId }, _count: true });

/** Uma hora que acabou de ser liberada, com duas pessoas esperando por ela. */
async function createReleasedHour() {
  const business = await createOpenBusiness();
  const { tenantId, service, professional } = business;
  const date = addDaysToDate(localDate(new Date(), "America/Sao_Paulo"), 2);
  const [from, until] = [at("10:00", date), at("11:00", date)];
  for (const customer of [business.customer, await createCustomer(tenantId)]) {
    await adminDb.waitlistEntry.create({
      data: {
        tenantId,
        customerId: customer.id,
        serviceId: service.id,
        earliestAt: from,
        latestAt: until,
      },
    });
  }
  const released = { from: from.toISOString(), until: until.toISOString() };
  await adminDb.outboxEvent.create({
    data: {
      tenantId,
      type: "agenda.released",
      payload: { professionalId: professional.id, ...released },
      dedupeKey: "agenda.released:teste",
      availableAt: new Date(),
    },
  });
  return { tenantId, from };
}

describe("worker morto no meio", () => {
  it("antes de enviar: outro assume e envia uma vez", async () => {
    const tenantId = await createDueReminders(1);
    const victim = await spawnWorker({ hangsAt: "antes de enviar" });
    await waitUntilHung();
    await kill(victim);
    expect(deliveries().attempts).toEqual([]);

    await spawnWorker();
    await waitUntilDone(tenantId);
    expect(deliveries().attempts).toHaveLength(1);
    expect(await remindersOf(tenantId)).toEqual([{ status: "sent", _count: 1 }]);
  });

  it("depois de enviar e antes de anotar: sai de novo, com a mesma chave", async () => {
    const tenantId = await createDueReminders(1);
    const victim = await spawnWorker({ hangsAt: "depois de enviar" });
    await waitUntilHung();
    await kill(victim);
    expect(await remindersOf(tenantId)).toEqual([{ status: "scheduled", _count: 1 }]);

    await spawnWorker();
    await waitUntilDone(tenantId);
    expect(deliveries().attempts).toHaveLength(2);
    expect(deliveries().unique.size).toBe(1);
    expect(await remindersOf(tenantId)).toEqual([{ status: "sent", _count: 1 }]);
  });

  it("antes do commit: nada fica pela metade, e cada pessoa recebe uma oferta", async () => {
    const { tenantId, from } = await createReleasedHour();
    const victim = await spawnWorker({ hangsAt: "antes do commit" });
    await waitUntilHung();
    await kill(victim);
    expect(await adminDb.waitlistOffer.count({ where: { tenantId } })).toBe(0);

    await spawnWorker();
    await waitUntilDone(tenantId);
    const offers = await adminDb.waitlistOffer.findMany({
      where: { tenantId },
      orderBy: { startsAt: "asc" },
    });
    expect(offers).toMatchObject([
      { status: "pending", startsAt: from },
      { status: "pending", startsAt: addMinutes(from, 30) },
    ]);
    expect(new Set(offers.map(({ entryId }) => entryId)).size).toBe(2);
    expect(deliveries().attempts).toHaveLength(2);
  });

  it("depois do sim do cliente: marca uma vez, e ele fica sabendo uma vez", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const day = addDaysToDate(localDate(new Date(), "America/Sao_Paulo"), 2);
    // No passado, para o relógio da conversa não correr à frente do relógio do worker.
    const chat = startChat(business, { startsAt: addMinutes(new Date(), -5) });
    const [, month, date] = day.split("-");
    expect(await chat.say("quero marcar", `dia ${date}/${month} às 10h`)).toContain(
      "Posso marcar? Responda SIM ou NÃO.",
    );
    await chat.write("sim");

    const victim = await spawnWorker({ hangsAt: "depois de mudar a agenda" });
    await waitUntilHung();
    await kill(victim);
    const appointments = () => adminDb.appointment.findMany({ where: { tenantId } });
    expect(await appointments()).toHaveLength(1);
    expect(deliveries().attempts).toEqual([]);

    await spawnWorker();
    await waitUntilDone(tenantId);
    expect(await appointments()).toMatchObject([
      { startsAt: instantAt(day, 600, "America/Sao_Paulo"), status: "confirmed" },
    ]);
    expect(deliveries().attempts).toHaveLength(1);
    expect((await chat.stored()).messages.at(-1)).toMatchObject({
      status: "sent",
      body: expect.stringContaining("Marcado: Corte com Rita"),
    });
  });

  it("várias vezes seguidas: tudo sai, e só se repete o que estava saindo na hora", async () => {
    const count = 80;
    const tenantId = await createDueReminders(count);
    const interrupted = () =>
      adminDb.outboxEvent.count({ where: { tenantId, status: "processing" } });
    for (const survivesMs of [60, 130, 210, 340]) {
      const victim = await spawnWorker({ sendMs: 40 });
      await sleep(survivesMs);
      // Em uma máquina ocupada, o tempo acima pode não dar nem para ele começar.
      await vi.waitFor(async () => expect(await interrupted()).toBeGreaterThan(0), TIMEOUT);
      await kill(victim);
    }
    // Só vale se alguém morreu mesmo com trabalho na mão e ainda havia o que fazer.
    expect(await interrupted()).toBeGreaterThan(0);

    await spawnWorker();
    await waitUntilDone(tenantId);
    expect(await remindersOf(tenantId)).toEqual([{ status: "sent", _count: count }]);
    const events = await adminDb.outboxEvent.findMany({ where: { tenantId } });
    expect(events.some(({ attempts }) => attempts > 1)).toBe(true);
    // Uma tentativa a mais só existe se um worker morreu com o evento na mão.
    const { attempts: delivered } = deliveries();
    const unexplained = events.filter(({ id, attempts }) => {
      const times = delivered.filter((key) => key === id).length;
      return times < 1 || times > attempts;
    });
    expect(unexplained).toEqual([]);
  });

  it("o mesmo evento derruba três workers, e o quarto ainda consegue pegá-lo", async () => {
    const tenantId = await createDueReminders(1);
    for (let death = 1; death <= 3; death++) {
      const victim = await spawnWorker({ hangsAt: "antes de enviar" });
      await vi.waitFor(
        () => expect(notes().filter(({ hangingAt }) => hangingAt)).toHaveLength(death),
        TIMEOUT,
      );
      await kill(victim);
    }
    await spawnWorker();
    await waitUntilDone(tenantId);
    expect(await adminDb.outboxEvent.findMany({ where: { tenantId } })).toMatchObject([
      { status: "done", attempts: 4 },
    ]);
  });
});

describe("fila", () => {
  it("dois workers dividem o trabalho, sem repetir nenhum evento", async () => {
    const count = 60;
    const tenantId = await createDueReminders(count);
    const [one, other] = [recordingProvider(), recordingProvider()];
    runWorker(one);
    runWorker(other);
    await waitUntilDone(tenantId);

    const keys = [...one.sent, ...other.sent].map(({ idempotencyKey }) => idempotencyKey);
    expect(keys).toHaveLength(count);
    expect(new Set(keys).size).toBe(count);
    expect(await adminDb.outboxEvent.count({ where: { tenantId, attempts: { not: 1 } } })).toBe(0);
  });

  it("o que falhou sai da fila e é tentado de novo", async () => {
    const tenantId = await createDueReminders(1);
    const { sent, resolveProvider } = recordingProvider();
    const send = vi.fn(resolveProvider().send).mockRejectedValueOnce(new Error("fora do ar"));
    runWorker({ resolveProvider: () => ({ ...resolveProvider(), send }) });

    const failed = { tenantId, status: "pending" as const, attempts: 1 };
    await vi.waitFor(
      async () => expect(await adminDb.outboxEvent.count({ where: failed })).toBe(1),
      TIMEOUT,
    );
    // A segunda tentativa só viria dez segundos depois.
    await adminDb.outboxEvent.updateMany({ where: failed, data: { availableAt: new Date() } });
    await waitUntilDone(tenantId);
    expect(sent).toHaveLength(1);
    expect(await remindersOf(tenantId)).toEqual([{ status: "sent", _count: 1 }]);
  });

  it("zerar o Redis no meio não perde evento", async () => {
    const count = 60;
    const tenantId = await createDueReminders(count);
    const { sent, resolveProvider } = recordingProvider();
    const slowly = () => ({
      ...resolveProvider(),
      send: async (...args: Parameters<ReturnType<typeof resolveProvider>["send"]>) => {
        await sleep(20);
        return resolveProvider().send(...args);
      },
    });
    runWorker({ resolveProvider: slowly });
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(5), TIMEOUT);
    expect(sent.length).toBeLessThan(count);
    await clearQueue();

    await waitUntilDone(tenantId);
    expect(sent).toHaveLength(count);
    expect(await remindersOf(tenantId)).toEqual([{ status: "sent", _count: count }]);
  });

  it("não guarda nada além de IDs no Redis", async () => {
    const tenantId = await createDueReminders(1);
    const event = await adminDb.outboxEvent.findFirstOrThrow({ where: { tenantId } });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const provider = recordingProvider().resolveProvider();
    runWorker({
      resolveProvider: () => ({
        ...provider,
        send: async (...args) => {
          await held;
          return provider.send(...args);
        },
      }),
    });

    const redis = new Redis(REDIS_URL);
    const job = await vi.waitFor(async () => {
      const data = await redis.hget(`bull:outbox:${event.id}`, "data");
      expect(data).not.toBeNull();
      return data;
    }, TIMEOUT);
    await redis.quit();
    release();
    expect(JSON.parse(job ?? "")).toEqual({ id: event.id, tenantId });
    await waitUntilDone(tenantId);
  });
});

describe("sinal de que o worker está bem", () => {
  it("bate a cada varredura, e para quando ela não consegue ler o outbox", async () => {
    const onSweep = vi.fn();
    vi.resetModules();
    const dueEvents = await import("@/server/modules/outbox/due-events");
    const { startWorker: startFresh } = await import("@/worker/start-worker");
    const worker = startFresh({ ...FAST, onSweep });
    try {
      await vi.waitFor(() => expect(onSweep.mock.calls.length).toBeGreaterThan(2), TIMEOUT);

      vi.spyOn(dueEvents, "findDueEvents").mockRejectedValue(new Error("banco fora"));
      await sleep(200);
      onSweep.mockClear();
      await sleep(300);
      expect(onSweep).not.toHaveBeenCalled();
    } finally {
      await worker.stop();
    }
  });
});

describe("Redis fora do ar", () => {
  /** Um Redis que o teste pode derrubar e levantar: repassa tudo para o de verdade. */
  class RedisProxy {
    private readonly target = new URL(REDIS_URL);
    private server: Server | undefined;
    private readonly sockets = new Set<Socket>();
    port = 0;

    get url(): string {
      return `redis://127.0.0.1:${this.port}${this.target.pathname}`;
    }

    async up(): Promise<void> {
      this.server = createServer((client) => {
        const upstream = connect(Number(this.target.port), this.target.hostname);
        for (const socket of [client, upstream]) {
          this.sockets.add(socket);
          socket.on("error", () => socket.destroy());
          socket.on("close", () => {
            client.destroy();
            upstream.destroy();
          });
        }
        client.pipe(upstream).pipe(client);
      }).listen(this.port, "127.0.0.1");
      await once(this.server, "listening");
      const address = this.server.address();
      if (address && typeof address === "object") this.port = address.port;
    }

    async down(): Promise<void> {
      const closed = this.server && once(this.server, "close");
      this.server?.close();
      for (const socket of this.sockets) socket.destroy();
      this.sockets.clear();
      await closed;
    }
  }

  it("os eventos esperam no banco, e o worker volta sozinho quando o Redis volta", async () => {
    const proxy = new RedisProxy();
    await proxy.up();
    vi.stubEnv("REDIS_URL", proxy.url);
    vi.resetModules();
    const { startWorker: startWithProxy } = await import("@/worker/start-worker");
    const { sent, resolveProvider } = recordingProvider();
    const worker = startWithProxy({ ...FAST, resolveProvider });
    try {
      const before = await createDueReminders(3);
      await waitUntilDone(before);

      await proxy.down();
      const during = await createDueReminders(3);
      await sleep(1_000);
      expect(await remindersOf(during)).toEqual([{ status: "scheduled", _count: 3 }]);

      await proxy.up();
      await waitUntilDone(during);
      expect(sent).toHaveLength(6);
    } finally {
      await worker.stop();
      await proxy.down();
    }
  });

  it("dá para subir e encerrar sem Redis nenhum", async () => {
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:1");
    vi.resetModules();
    const { startWorker: startWithoutRedis } = await import("@/worker/start-worker");
    const tenantId = await createDueReminders(1);
    const worker = startWithoutRedis(FAST);
    await sleep(500);
    await worker.stop();
    expect(await remindersOf(tenantId)).toEqual([{ status: "scheduled", _count: 1 }]);
  });
});

describe("processo do worker (npm run worker)", () => {
  function spawnMain(env: Record<string, string> = {}) {
    const child = spawn(process.execPath, ["--import", "tsx", "src/worker/main.ts"], {
      env: { ...process.env, LOG_LEVEL: "info", ...env },
    });
    children.push(child);
    const output: string[] = [];
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => output.push(chunk.toString()));
    return { child, output: () => output.join("") };
  }

  it("com SIGTERM, termina o que começou e sai com 0; o resto fica para o próximo", async () => {
    const count = 60;
    const tenantId = await createDueReminders(count);
    const { child, output } = spawnMain();
    await vi.waitFor(() => expect(output()).toContain("evento processado"), TIMEOUT);
    child.kill("SIGTERM");
    const [code] = (await once(child, "exit")) as [number | null];

    expect(code).toBe(0);
    expect(output()).toContain("worker encerrado");
    const unfinished = { tenantId, status: "processing" as const };
    expect(await adminDb.outboxEvent.count({ where: unfinished })).toBe(0);

    spawnMain();
    await waitUntilDone(tenantId);
    expect(await remindersOf(tenantId)).toEqual([{ status: "sent", _count: count }]);
    expect(await adminDb.outboxEvent.count({ where: { tenantId, attempts: { not: 1 } } })).toBe(0);
  });

  it("com ambiente inválido, encerra dizendo qual variável corrigir", async () => {
    const { child, output } = spawnMain({ REDIS_URL: "sem formato" });
    const [code] = (await once(child, "exit")) as [number | null];
    expect(code).toBe(1);
    expect(output()).toContain("REDIS_URL");
    expect(output()).not.toContain("sem formato");
  });
});
