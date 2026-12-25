import { describe, expect, it } from "vitest";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { processEvents } from "../support/outbox";
import { allowed, at, bookFor, customerActor, newRequest, NOW } from "../support/scheduling";

/** Quinta às 10:00. Os lembretes saem 24 h e 2 h antes. */
const STARTS_AT = at("10:00");
const DAY_BEFORE = addMinutes(STARTS_AT, -24 * 60);
const TWO_HOURS_BEFORE = addMinutes(STARTS_AT, -2 * 60);

/** Situação dos lembretes do agendamento, do mais distante ao mais próximo do horário. */
const remindersOf = async (appointmentId: string) => {
  const reminders = await adminDb.reminder.findMany({
    where: { appointmentId },
    orderBy: { minutesBefore: "desc" },
  });
  return reminders.map(({ status, sentAt }) => ({ status, sentAt }));
};

const SCHEDULED = { status: "scheduled", sentAt: null };
const SKIPPED = { status: "skipped", sentAt: null };
const sentAt = (instant: Date) => ({ status: "sent", sentAt: instant });

describe("lembretes", () => {
  it("cada um sai na hora dele, uma vez, com os dados do agendamento", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer, service, professional } = business;
    const { id } = await bookFor(business);

    expect(await processEvents(tenantId, addMinutes(DAY_BEFORE, -1))).toEqual([]);
    expect(await remindersOf(id)).toEqual([SCHEDULED, SCHEDULED]);

    const content = {
      kind: "appointment_reminder",
      asksForConfirmation: true,
      businessName: "Negócio de teste",
      timezone: "America/Sao_Paulo",
      serviceName: service.name,
      professionalName: professional.name,
      startsAt: STARTS_AT,
    };
    const from = business.channel.externalId;
    const to = { phone: customer.phone, whatsappUserId: null };
    expect(await processEvents(tenantId, DAY_BEFORE)).toEqual([
      { from, to, idempotencyKey: expect.any(String), content },
    ]);
    expect(await remindersOf(id)).toEqual([sentAt(DAY_BEFORE), SCHEDULED]);

    expect(await processEvents(tenantId, TWO_HOURS_BEFORE)).toEqual([
      {
        from,
        to,
        idempotencyKey: expect.any(String),
        content: { ...content, asksForConfirmation: false },
      },
    ]);
    expect(await remindersOf(id)).toEqual([sentAt(DAY_BEFORE), sentAt(TWO_HOURS_BEFORE)]);
    expect(await processEvents(tenantId, STARTS_AT)).toEqual([]);
  });

  it("cancelado não avisa ninguém, e o remarcado avisa do horário novo", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const change = { tenantId, actor: customerActor(), authorize: allowed };
    const cancelled = await bookFor(business);
    await cancelAppointment({ ...change, appointmentId: cancelled.id }, NOW);
    const old = await bookFor(business, { startsAt: at("11:00") });
    const startsAt = at("15:00");
    const moved = await rescheduleAppointment(
      { ...change, appointmentId: old.id, source: "public_page", startsAt },
      newRequest(),
      NOW,
    );

    const messages = await processEvents(tenantId, at("13:00"));
    expect(messages.map(({ content }) => content)).toMatchObject([{ startsAt }]);
    expect(await remindersOf(cancelled.id)).toEqual([SKIPPED, SKIPPED]);
    expect(await remindersOf(old.id)).toEqual([SKIPPED, SKIPPED]);
    expect(await remindersOf(moved.id)).toEqual([SKIPPED, sentAt(at("13:00"))]);
  });

  it("depois de uma parada, só o mais próximo do horário sai", async () => {
    const business = await createOpenBusiness();
    const { id } = await bookFor(business);
    const late = addMinutes(TWO_HOURS_BEFORE, 10);
    expect(await processEvents(business.tenantId, late)).toHaveLength(1);
    expect(await remindersOf(id)).toEqual([SKIPPED, sentAt(late)]);
  });

  type Change = (business: OpenBusinessFixture) => Promise<unknown>;
  it.each<[string, Change]>([
    [
      "a regra foi desligada",
      ({ tenantId }) =>
        adminDb.reminderRule.updateMany({ where: { tenantId }, data: { active: false } }),
    ],
    [
      "o negócio foi suspenso",
      ({ tenantId }) =>
        adminDb.tenant.update({ where: { id: tenantId }, data: { status: "suspended" } }),
    ],
    [
      "o canal foi desligado",
      ({ tenantId }) =>
        adminDb.messagingChannel.updateMany({ where: { tenantId }, data: { active: false } }),
    ],
    [
      "o cliente ficou sem contato",
      ({ customer }) =>
        adminDb.customer.update({ where: { id: customer.id }, data: { phone: null } }),
    ],
    [
      "o atendimento foi concluído",
      ({ tenantId }) =>
        adminDb.appointment.updateMany({ where: { tenantId }, data: { status: "completed" } }),
    ],
  ])("não sai se %s", async (_, change) => {
    const business = await createOpenBusiness();
    const { id } = await bookFor(business);
    await change(business);
    expect(await processEvents(business.tenantId, DAY_BEFORE)).toEqual([]);
    expect(await remindersOf(id)).toEqual([SKIPPED, SCHEDULED]);
  });

  it("não sai se o atendimento já começou", async () => {
    const business = await createOpenBusiness();
    const { id } = await bookFor(business);
    expect(await processEvents(business.tenantId, STARTS_AT)).toEqual([]);
    expect(await remindersOf(id)).toEqual([SKIPPED, SKIPPED]);
  });

  it("uma regra desligada não cala a outra", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const { id } = await bookFor(business);
    await adminDb.reminderRule.updateMany({
      where: { tenantId, minutesBefore: 2 * 60 },
      data: { active: false },
    });
    expect(await processEvents(tenantId, TWO_HOURS_BEFORE)).toHaveLength(1);
    expect(await remindersOf(id)).toEqual([sentAt(TWO_HOURS_BEFORE), SKIPPED]);
  });

  it("vai para quem só tem o ID do WhatsApp", async () => {
    const business = await createOpenBusiness();
    const { tenantId } = business;
    const whatsappUserId = `bsuid-${business.customer.id}`;
    const customer = await createCustomer(tenantId, { phone: null, whatsappUserId });
    await bookFor(business, { customer });
    const [message] = await processEvents(tenantId, DAY_BEFORE);
    expect(message?.to).toEqual({ phone: null, whatsappUserId });
  });
});
