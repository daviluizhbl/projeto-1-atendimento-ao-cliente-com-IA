import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as alerts } from "@/app/api/alerts/route";
import { POST as sendCode } from "@/app/api/public/[slug]/verifications/route";
import { DailyLimitError, getDailyUsage, takePlace } from "@/server/modules/messaging/daily-limit";
import { fakeProvider } from "@/server/modules/messaging/fake-provider";
import { DeliveryError, type MessageContent } from "@/server/modules/messaging/provider";
import { handleStuckEvents, listStuckEvents } from "@/server/modules/outbox/stuck-events";
import { signIn } from "../support/api";
import { startChat } from "../support/conversation";
import {
  addMinutes,
  adminDb,
  createOpenBusiness,
  uniquePhone,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { processEvents } from "../support/outbox";
import { at, bookFor, NOW, staffActor, storedEvents, TODAY } from "../support/scheduling";

// O que segura a conta do WhatsApp quando o ataque vem de muitos telefones e muitos endereços.

const LIMIT = 10;
let business: OpenBusinessFixture;
beforeEach(async () => {
  business = await createOpenBusiness({ settings: { dailyMessageLimit: LIMIT } });
});
afterEach(() => vi.restoreAllMocks());

const CODE: MessageContent = { kind: "verification_code", businessName: "Teste", code: "123456" };
const NOTICE = { kind: "appointment_reminder" } as MessageContent;
const REPLY: MessageContent = { kind: "text", text: "Oi" };

const take = (content: MessageContent, now = NOW) => takePlace(business.tenantId, content, now);
const takeMany = async (content: MessageContent, times: number) => {
  const taken = await Promise.allSettled(Array.from({ length: times }, () => take(content)));
  return taken.filter(({ status }) => status === "fulfilled").length;
};
const usage = (now = NOW) => getDailyUsage(business.tenantId, now);
const setLimit = (dailyMessageLimit: number) =>
  adminDb.tenantSettings.update({
    where: { tenantId: business.tenantId },
    data: { dailyMessageLimit },
  });
/** Alguém que chega pela página pública de um lugar novo, com um telefone novo. */
const askForCode = ({ tenant }: OpenBusinessFixture = business) =>
  call(sendCode, "POST", { params: { slug: tenant.slug }, body: { phone: uniquePhone() } });

describe("o teto do dia", () => {
  it("muitos ao mesmo tempo: passam os que cabem, e nem um a mais", async () => {
    expect(await takeMany(NOTICE, 3 * LIMIT)).toBe(LIMIT);
    expect(await usage()).toEqual({ limit: LIMIT, sent: LIMIT, codes: 0, isOver: true });
    await expect(take(NOTICE)).rejects.toThrow(DailyLimitError);
  });

  it("os códigos param na metade, e os lembretes continuam", async () => {
    expect(await takeMany(CODE, LIMIT)).toBe(LIMIT / 2);
    expect(await usage()).toMatchObject({ sent: LIMIT / 2, codes: LIMIT / 2, isOver: true });
    expect(await takeMany(NOTICE, LIMIT)).toBe(LIMIT / 2);
  });

  it("resposta em uma conversa não é paga: não conta e sempre sai", async () => {
    await takeMany(NOTICE, LIMIT);
    expect(await take(REPLY)).toBeNull();
    expect(await startChat(business).say("oi")).toContain("Como posso ajudar?");
    expect(await usage()).toMatchObject({ sent: LIMIT });
  });

  it("vira à meia-noite do negócio, e não à do servidor", async () => {
    // 23:30 e 00:30 em São Paulo: em Londres, as duas já são do mesmo dia.
    const [lateNight, afterMidnight] = [at("23:30", TODAY), at("00:30", "2027-03-02")];
    await take(NOTICE, lateNight);
    expect(await usage(lateNight)).toMatchObject({ sent: 1 });
    expect(await usage(afterMidnight)).toMatchObject({ sent: 0 });
  });

  it("o de um negócio não gasta o do outro", async () => {
    const other = await createOpenBusiness();
    await takeMany(NOTICE, LIMIT);
    expect(await getDailyUsage(other.tenantId, NOW)).toMatchObject({ sent: 0, isOver: false });
  });
});

describe("um ataque de muitos telefones e endereços na página pública", () => {
  it("chega ao teto e diz o que fazer; o negócio ao lado nem percebe", async () => {
    const send = vi.spyOn(fakeProvider, "send");
    const answers = await Promise.all(Array.from({ length: LIMIT }, () => askForCode()));
    const refused = answers.filter(({ status }) => status !== 201);
    expect(send).toHaveBeenCalledTimes(LIMIT / 2);
    expect(refused).toHaveLength(LIMIT / 2);
    for (const { status, body } of refused) {
      expect(status).toBe(503);
      expect(body.error).toMatchObject({
        code: "no_more_codes",
        message: expect.stringContaining("fale direto com o negócio"),
      });
    }
    expect((await askForCode(await createOpenBusiness())).status).toBe(201);
  });

  it("a equipe fica sabendo, e só quem cuida do negócio", async () => {
    const now = new Date();
    for (let count = 0; count < LIMIT / 2; count++) await take(CODE, now);
    const read = async (role: "admin" | "staff") => {
      const cookie = await signIn(business.tenantId, { role });
      return (await call(alerts, "GET", { cookie })).body.isOverDailyLimit;
    };
    expect(await read("admin")).toBe(true);
    expect(await read("staff")).toBeNull();
  });

  it("código que não saiu devolve a vez; o que talvez tenha saído, não", async () => {
    const send = vi.spyOn(fakeProvider, "send");
    send.mockRejectedValueOnce(new DeliveryError("meta_131026", "refused"));
    expect((await askForCode()).status).toBe(503);
    expect(await usage(new Date())).toMatchObject({ sent: 0, codes: 0 });
    send.mockRejectedValueOnce(new DOMException("tempo esgotado", "TimeoutError"));
    expect((await askForCode()).status).toBe(503);
    expect(await usage(new Date())).toMatchObject({ sent: 1, codes: 1 });
  });
});

describe("lembrete depois do teto", () => {
  it("não sai nem se perde: aparece no painel, e sai quando o limite aumenta", async () => {
    await bookFor(business, { startsAt: at("10:00") });
    const dayBefore = at("10:00", "2027-03-03");
    for (let count = 0; count < LIMIT; count++) await take(NOTICE, dayBefore);
    expect(await processEvents(business.tenantId, dayBefore)).toEqual([]);

    const { events } = await listStuckEvents(business.tenantId);
    expect(events).toMatchObject([{ type: "reminder.due", errorCode: "daily_message_limit" }]);
    // Recusado na hora: insistir a manhã toda não mudaria nada.
    const reminders = await storedEvents(business.tenantId, "reminder.due");
    expect(reminders.find(({ id }) => id === events[0]?.id)).toMatchObject({
      status: "dead",
      attempts: 1,
      sentAt: null,
    });

    await setLimit(LIMIT + 1);
    const later = addMinutes(dayBefore, 30);
    const ids = events.map(({ id }) => id);
    await handleStuckEvents(business.tenantId, { action: "retry", ids }, staffActor(), later);
    expect(await processEvents(business.tenantId, later)).toMatchObject([
      { content: { kind: "appointment_reminder" } },
    ]);
    expect(await usage(later)).toMatchObject({ sent: LIMIT + 1 });
  });

  it("provedor fora do ar: cada tentativa devolve a vez que usou", async () => {
    await bookFor(business, { startsAt: at("10:00") });
    const dayBefore = at("10:00", "2027-03-03");
    const down = () => ({
      name: "fake" as const,
      send: () => Promise.reject(new DeliveryError("meta_131000", "temporary")),
    });
    await processEvents(business.tenantId, dayBefore, { resolveProvider: down });
    await processEvents(business.tenantId, addMinutes(dayBefore, 5), { resolveProvider: down });
    expect(await usage(dayBefore)).toMatchObject({ sent: 0 });
  });
});
