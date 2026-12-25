import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { recordDeliveryUpdate } from "@/server/modules/conversations/delivery-updates";
import {
  DeliveryError,
  type MessagingProvider,
  type OutboundMessage,
} from "@/server/modules/messaging/provider";
import { findDueEvents, isOutboxLate } from "@/server/modules/outbox/due-events";
import { publish } from "@/server/modules/outbox/events";
import { processEvent, type Processing } from "@/server/modules/outbox/process-event";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { withTenant } from "@/server/platform/db";
import { currentRequestContext, runInRequestContext } from "@/server/platform/request-context";
import { addMinutes, adminDb, createOpenBusiness } from "../support/fixtures";
import { handlers, recordingProvider } from "../support/outbox";
import { allowed, at, bookFor, staffActor, storedEvents } from "../support/scheduling";

const DUE = addMinutes(at("10:00"), -24 * 60);

/** Um agendamento e o evento do lembrete de 24 h dele, que vence em DUE. */
async function createDueReminder() {
  const business = await createOpenBusiness();
  const { tenantId } = business;
  const { id: appointmentId } = await bookFor(business);
  const [event] = await adminDb.outboxEvent.findMany({ where: { tenantId, availableAt: DUE } });
  if (!event) throw new Error("O lembrete não gerou evento.");
  return { ...business, appointmentId, event };
}

const eventNow = (id: string) => adminDb.outboxEvent.findUniqueOrThrow({ where: { id } });
const reminderOf = (tenantId: string) =>
  adminDb.reminder.findFirstOrThrow({ where: { tenantId, minutesBefore: 24 * 60 } });

const at24h = (overrides: Partial<Processing> = {}): Processing => ({
  handlers,
  clock: () => DUE,
  ...recordingProvider(),
  ...overrides,
});

const providerThat = (send: MessagingProvider["send"]) => () => ({ name: "fake" as const, send });

it("a mesma origem não registra um evento duas vezes, nem desfaz a transação", async () => {
  const { tenantId } = await createOpenBusiness();
  const payload = { entryId: randomUUID() };
  const event = { type: "waitlist.returned" as const, subject: "oferta", payload };
  for (let time = 0; time < 2; time++) {
    await withTenant(tenantId, (db) => publish(db, tenantId, [event]));
  }
  expect(await storedEvents(tenantId)).toMatchObject([{ type: event.type, payload }]);
});

describe("processar um evento do outbox", () => {
  it("dois workers ao mesmo tempo: um só processa", async () => {
    const { tenantId, event } = await createDueReminder();
    const { sent, resolveProvider } = recordingProvider();
    await Promise.all(
      Array.from({ length: 6 }, () => processEvent(event, at24h({ resolveProvider }))),
    );
    expect(sent).toHaveLength(1);
    expect(await eventNow(event.id)).toMatchObject({
      status: "done",
      attempts: 1,
      processedAt: DUE,
    });
    expect(await reminderOf(tenantId)).toMatchObject({ status: "sent" });
  });

  it("não processa antes da hora, depois de concluído nem pelo negócio errado", async () => {
    const { event } = await createDueReminder();
    const other = await createOpenBusiness();
    const { sent, resolveProvider } = recordingProvider();

    const early = at24h({ resolveProvider, clock: () => addMinutes(DUE, -1) });
    await processEvent(event, early);
    await processEvent({ ...event, tenantId: other.tenantId }, at24h({ resolveProvider }));
    expect(sent).toEqual([]);
    expect(await eventNow(event.id)).toMatchObject({ status: "pending", attempts: 0 });

    await processEvent(event, at24h({ resolveProvider }));
    await processEvent(event, at24h({ resolveProvider, clock: () => addMinutes(DUE, 120) }));
    expect(sent).toHaveLength(1);
  });

  it("quem pegou e morreu perde a vez quando o prazo vence, e não antes", async () => {
    const { event } = await createDueReminder();
    await adminDb.outboxEvent.update({
      where: { id: event.id },
      data: { status: "processing", attempts: 1, availableAt: addMinutes(DUE, 1) },
    });
    const { sent, resolveProvider } = recordingProvider();
    await processEvent(event, at24h({ resolveProvider }));
    expect(sent).toEqual([]);
    await processEvent(event, at24h({ resolveProvider, clock: () => addMinutes(DUE, 1) }));
    expect(sent).toHaveLength(1);
    expect(await eventNow(event.id)).toMatchObject({ status: "done", attempts: 2 });
  });

  it("quem perde o prazo no meio não grava nada: quem assumiu é que conclui", async () => {
    const { tenantId, event } = await createDueReminder();
    const sent: OutboundMessage[] = [];
    const later = addMinutes(DUE, 2);

    const slow = providerThat(async (message) => {
      sent.push(message);
      // Enquanto este envio não volta, o prazo vence e outro worker faz o trabalho todo.
      const quick = providerThat(async (repeated) => {
        sent.push(repeated);
        return { externalId: "rápido" };
      });
      await processEvent(event, at24h({ resolveProvider: quick, clock: () => later }));
      return { externalId: "lento" };
    });
    await processEvent(event, at24h({ resolveProvider: slow }));

    expect(await eventNow(event.id)).toMatchObject({
      status: "done",
      attempts: 2,
      processedAt: later,
    });
    expect(await reminderOf(tenantId)).toMatchObject({ status: "sent", sentAt: later });
    // O provedor recebeu duas vezes a mesma chave: é por ela que se reconhece a repetição.
    expect(sent).toHaveLength(2);
    expect(new Set(sent.map(({ idempotencyKey }) => idempotencyKey))).toEqual(new Set([event.id]));
  });

  it("quem perdeu o prazo e falha não tira o evento de quem ainda está trabalhando", async () => {
    const { event } = await createDueReminder();
    const later = addMinutes(DUE, 2);
    const second = new EventEmitter();
    let working: Promise<void> | undefined;

    const first = providerThat(async () => {
      const resolveProvider = providerThat(async () => {
        second.emit("enviando");
        await once(second, "enviado");
        return { externalId: "segundo" };
      });
      working = processEvent(event, at24h({ resolveProvider, clock: () => later }));
      await once(second, "enviando");
      throw new Error("provedor fora do ar");
    });
    await processEvent(event, at24h({ resolveProvider: first }));
    expect(await eventNow(event.id)).toMatchObject({
      status: "processing",
      attempts: 2,
      availableAt: addMinutes(later, 1),
      lastError: null,
    });

    second.emit("enviado");
    await working;
    expect(await eventNow(event.id)).toMatchObject({ status: "done", processedAt: later });
  });

  it("falhou: nada fica pela metade e a próxima tentativa espera cada vez mais", async () => {
    const { tenantId, event } = await createDueReminder();
    const refuse = at24h({
      handlers: {
        ...handlers,
        "reminder.due": {
          finish: async (db, { tenantId: tenant }) => {
            await db.reminder.updateMany({ where: { tenantId: tenant }, data: { status: "sent" } });
            throw new TypeError("Ana, +5511999999999");
          },
        },
      },
    });

    let now = DUE;
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 8; attempt++) {
      const failingAt = now;
      await processEvent(event, { ...refuse, clock: () => failingAt });
      const { status, attempts, availableAt, lastError } = await eventNow(event.id);
      // Só o tipo do erro: a mensagem pode citar dado pessoal.
      expect({ status, attempts, lastError }).toEqual({
        status: "pending",
        attempts: attempt,
        lastError: "TypeError",
      });
      waits.push((availableAt.getTime() - failingAt.getTime()) / 1000);
      now = availableAt;
    }
    expect(waits).toEqual([10, 20, 40, 80, 160, 320, 600, 600]);
    expect(await reminderOf(tenantId)).toMatchObject({ status: "scheduled" });

    const recovered = now;
    await processEvent(event, at24h({ clock: () => recovered }));
    expect(await eventNow(event.id)).toMatchObject({ status: "done", lastError: null });
  });

  it("depois da última tentativa vira dead, e o lembrete, failed", async () => {
    const { tenantId, event } = await createDueReminder();
    const send = vi.fn().mockRejectedValue(new Error("fora do ar"));
    const lastTry = { status: "pending" as const, attempts: 11 };
    await adminDb.outboxEvent.update({ where: { id: event.id }, data: lastTry });

    const broken = at24h({ resolveProvider: providerThat(send) });
    await processEvent(event, broken);
    await processEvent(event, { ...broken, clock: () => addMinutes(DUE, 600) });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await eventNow(event.id)).toMatchObject({
      status: "dead",
      attempts: 12,
      lastError: "Error",
    });
    expect(await reminderOf(tenantId)).toMatchObject({ status: "failed", sentAt: null });
  });

  it.each([
    ["saiu, fica como enviado", true, "sent"],
    ["falhou de vez, fica como ignorado: não há o que resolver", false, "skipped"],
  ])("cancelado durante o envio, o lembrete que %s", async (_, delivered, status) => {
    const { tenantId, appointmentId, event } = await createDueReminder();
    await adminDb.outboxEvent.update({ where: { id: event.id }, data: { attempts: 11 } });
    const resolveProvider = providerThat(async () => {
      const change = { tenantId, appointmentId, actor: staffActor(), authorize: allowed };
      await cancelAppointment(change, DUE);
      if (!delivered) throw new Error("fora do ar");
      return { externalId: "enviado" };
    });
    await processEvent(event, at24h({ resolveProvider }));
    expect(await reminderOf(tenantId)).toMatchObject({ status });
  });

  it("evento que derruba quem o pega é abandonado sem ser executado de novo", async () => {
    const { event } = await createDueReminder();
    await adminDb.outboxEvent.update({
      where: { id: event.id },
      data: { status: "processing", attempts: 12 },
    });
    const { sent, resolveProvider } = recordingProvider();
    await processEvent(event, at24h({ resolveProvider }));
    expect(sent).toEqual([]);
    expect(await eventNow(event.id)).toMatchObject({ status: "dead", attempts: 13 });
  });

  it.each([
    ["de tipo desconhecido", { type: "algo.novo" }],
    ["com conteúdo inválido", { payload: { reminderId: "não é um ID" } }],
  ])("evento %s é tentado de novo e, no fim, abandonado", async (_, change) => {
    const { event } = await createDueReminder();
    await adminDb.outboxEvent.update({ where: { id: event.id }, data: change });
    await processEvent(event, at24h());
    expect(await eventNow(event.id)).toMatchObject({ status: "pending", attempts: 1 });
    await adminDb.outboxEvent.update({
      where: { id: event.id },
      data: { attempts: 11, availableAt: DUE },
    });
    await processEvent(event, at24h());
    expect(await eventNow(event.id)).toMatchObject({
      status: "dead",
      lastError: "UnreadableEventError",
    });
  });

  it.each(["refused", "unreachable"] as const)(
    "recusa definitiva (%s) não gasta as 12 tentativas",
    async (problem) => {
      const { tenantId, event } = await createDueReminder();
      const send = vi.fn().mockRejectedValue(new DeliveryError("meta_131026", problem));
      await processEvent(event, at24h({ resolveProvider: providerThat(send) }));
      expect(send).toHaveBeenCalledTimes(1);
      expect(await eventNow(event.id)).toMatchObject({
        status: "dead",
        attempts: 1,
        lastError: "meta_131026",
      });
      expect(await reminderOf(tenantId)).toMatchObject({ status: "failed" });
    },
  );

  it("recusa passageira é tentada de novo", async () => {
    const { event } = await createDueReminder();
    const send = vi.fn().mockRejectedValue(new DeliveryError("meta_131056", "temporary"));
    await processEvent(event, at24h({ resolveProvider: providerThat(send) }));
    expect(await eventNow(event.id)).toMatchObject({
      status: "pending",
      lastError: "meta_131056",
    });
  });

  it("saiu, mas o banco falhou ao anotar: a próxima tentativa conclui sem mandar de novo", async () => {
    const { tenantId, event } = await createDueReminder();
    const { sent, resolveProvider } = recordingProvider();
    const broken: Processing["handlers"] = {
      ...handlers,
      "reminder.due": {
        ...handlers["reminder.due"],
        finish: async () => {
          throw new Error("o banco caiu");
        },
      },
    };
    await processEvent(event, at24h({ resolveProvider, handlers: broken }));
    expect(await eventNow(event.id)).toMatchObject({ status: "pending", sentAt: DUE });

    const later = addMinutes(DUE, 1);
    await processEvent(event, at24h({ resolveProvider, clock: () => later }));
    expect(sent).toHaveLength(1);
    expect(await eventNow(event.id)).toMatchObject({ status: "done", sentAt: DUE });
    // Vale a hora em que saiu, não a da segunda tentativa.
    expect(await reminderOf(tenantId)).toMatchObject({ status: "sent", sentAt: DUE });
  });

  it("a conexão caiu depois de o provedor aceitar: o aviso dele impede mandar de novo", async () => {
    const { tenantId, event } = await createDueReminder();
    const send = vi.fn(async ({ idempotencyKey }: OutboundMessage) => {
      const accepted = { externalId: "aceita", idempotencyKey, status: "sent" as const, at: DUE };
      await recordDeliveryUpdate(tenantId, { ...accepted, code: null, unreachable: false });
      throw new Error("sem resposta");
    });
    await processEvent(event, at24h({ resolveProvider: providerThat(send) }));
    expect(await eventNow(event.id)).toMatchObject({ status: "pending", sentAt: DUE });

    const later = addMinutes(DUE, 1);
    await processEvent(event, at24h({ resolveProvider: providerThat(send), clock: () => later }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(await eventNow(event.id)).toMatchObject({ status: "done", sentAt: DUE });
    expect(await reminderOf(tenantId)).toMatchObject({ status: "sent", sentAt: DUE });
  });

  it("carrega o correlation ID da requisição que o originou", async () => {
    const correlationId = `teste-${randomUUID()}`;
    const { event } = await runInRequestContext({ correlationId }, createDueReminder);

    const seen: (string | undefined)[] = [];
    const resolveProvider = providerThat(async () => {
      seen.push(currentRequestContext()?.correlationId);
      return { externalId: "teste" };
    });
    await processEvent(event, at24h({ resolveProvider }));
    expect(seen).toEqual([correlationId]);
  });
});

describe("varrer o outbox", () => {
  /** Longe de tudo o que os outros testes criam, que vence de 2026 em diante. */
  const LONG_AGO = new Date("2020-01-01T12:00:00Z");

  it("acha o que já venceu, de todos os negócios, do mais antigo ao mais novo", async () => {
    const [one, other] = [await createOpenBusiness(), await createOpenBusiness()];
    const create = (
      tenantId: string,
      minutes: number,
      status: "pending" | "processing" | "done" | "dead",
    ) =>
      adminDb.outboxEvent.create({
        data: {
          tenantId,
          type: "teste",
          payload: {},
          dedupeKey: `${status}:${minutes}`,
          status,
          availableAt: addMinutes(LONG_AGO, minutes),
        },
      });
    const third = await create(one.tenantId, -1, "pending");
    const first = await create(other.tenantId, -3, "processing");
    const second = await create(one.tenantId, -2, "pending");
    await create(one.tenantId, -5, "done");
    await create(one.tenantId, -5, "dead");
    await create(one.tenantId, 1, "pending");

    const due = await findDueEvents(10, LONG_AGO);
    expect(due).toEqual([first, second, third].map(({ id, tenantId }) => ({ id, tenantId })));
    expect(await findDueEvents(2, LONG_AGO)).toEqual(due.slice(0, 2));

    expect(await isOutboxLate(2 * 60_000, LONG_AGO)).toBe(true);
    expect(await isOutboxLate(4 * 60_000, LONG_AGO)).toBe(false);
    await adminDb.outboxEvent.deleteMany({ where: { type: "teste" } });
  });

  it("dos que têm a mesma chave, só o primeiro que ainda não terminou", async () => {
    const [one, other] = [await createOpenBusiness(), await createOpenBusiness()];
    let order = 0;
    const create = (tenantId: string, orderingKey: string | null, minutes: number) =>
      adminDb.outboxEvent.create({
        data: {
          tenantId,
          orderingKey,
          type: "teste-ordem",
          payload: {},
          dedupeKey: `${order++}`,
          availableAt: addMinutes(LONG_AGO, minutes),
        },
      });
    const first = await create(one.tenantId, "conversa", -1);
    // Vence antes, mas foi publicado depois: a ordem é a de publicação.
    const second = await create(one.tenantId, "conversa", -9);
    const sameKeyElsewhere = await create(other.tenantId, "conversa", -5);
    const [free, alsoFree] = [
      await create(one.tenantId, null, -4),
      await create(one.tenantId, null, -3),
    ];
    const dueIds = async () => (await findDueEvents(10, LONG_AGO)).map(({ id }) => id);
    const others = [sameKeyElsewhere.id, free.id, alsoFree.id];
    expect(await dueIds()).toEqual([...others, first.id]);

    const settleFirst = (data: { status: "processing" | "pending" | "dead"; availableAt: Date }) =>
      adminDb.outboxEvent.update({ where: { id: first.id }, data });
    // Em andamento ou esperando nova tentativa, ele ainda segura os seguintes.
    for (const status of ["processing", "pending"] as const) {
      await settleFirst({ status, availableAt: addMinutes(LONG_AGO, 1) });
      expect(await dueIds()).toEqual(others);
    }
    // Abandonado, não segura mais ninguém.
    await settleFirst({ status: "dead", availableAt: LONG_AGO });
    expect(await dueIds()).toEqual([second.id, ...others]);
    await adminDb.outboxEvent.deleteMany({ where: { type: "teste-ordem" } });
  });
});
