import { beforeAll, describe, expect, it } from "vitest";
import { expectDatabaseError, PG } from "../support/database-errors";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createBusiness,
  createBusinessWithEverything,
  uniquePhone,
  type BusinessFixture,
} from "../support/fixtures";

// O backend valida antes e com mensagem melhor. Aqui se prova que um bug nele não grava lixo.

let business: BusinessFixture;
let tenantId: string;
let professionalId: string;
beforeAll(async () => {
  business = await createBusinessWithEverything();
  tenantId = business.tenantId;
  professionalId = business.professional.id;
});

const startsAt = new Date("2027-04-05T12:00:00Z");
const backwards = { weekday: 1, startMinute: 1080, endMinute: 540 };
const service = { name: "Impossível", durationMinutes: 30, priceCents: 0 };

/** Regra do banco, um jeito de violá-la e a escrita. A mesma regra pode ter vários casos. */
const refusals: [rule: string, situation: string, write: () => Promise<unknown>][] = [
  [
    "appointments_time_order",
    "termina antes de começar",
    () =>
      adminDb.appointment.create({ data: appointmentData(business, { startsAt, minutes: -30 }) }),
  ],
  [
    "appointments_time_order",
    "ocupa menos tempo do que dura",
    () =>
      adminDb.appointment.create({
        data: {
          ...appointmentData(business, { startsAt }),
          blockedUntil: addMinutes(startsAt, 10),
        },
      }),
  ],
  [
    "appointments_price_not_negative",
    "preço negativo",
    () =>
      adminDb.appointment.create({
        data: { ...appointmentData(business, { startsAt }), priceCents: -1 },
      }),
  ],
  [
    "business_hours_valid_interval",
    "fecha antes de abrir",
    () => adminDb.businessHour.create({ data: { tenantId, ...backwards } }),
  ],
  [
    "business_hours_valid_interval",
    "dia da semana que não existe",
    () =>
      adminDb.businessHour.create({
        data: { tenantId, weekday: 7, startMinute: 540, endMinute: 1080 },
      }),
  ],
  [
    "business_hours_valid_interval",
    "passa da meia-noite",
    () =>
      adminDb.businessHour.create({
        data: { tenantId, weekday: 2, startMinute: 540, endMinute: 1441 },
      }),
  ],
  [
    "professional_shifts_valid_interval",
    "turno invertido",
    () => adminDb.professionalShift.create({ data: { tenantId, professionalId, ...backwards } }),
  ],
  [
    "professional_breaks_valid_interval",
    "pausa invertida",
    () => adminDb.professionalBreak.create({ data: { tenantId, professionalId, ...backwards } }),
  ],
  [
    "time_blocks_time_order",
    "bloqueio de duração zero",
    () => adminDb.timeBlock.create({ data: { tenantId, startsAt, endsAt: startsAt } }),
  ],
  [
    "services_valid_duration",
    "serviço sem duração",
    () => adminDb.service.create({ data: { tenantId, ...service, durationMinutes: 0 } }),
  ],
  [
    "services_price_not_negative",
    "preço negativo",
    () => adminDb.service.create({ data: { tenantId, ...service, priceCents: -1 } }),
  ],
  [
    "services_valid_buffers",
    "intervalo negativo antes",
    () => adminDb.service.create({ data: { tenantId, ...service, bufferBeforeMinutes: -5 } }),
  ],
  [
    "services_valid_buffers",
    "intervalo negativo depois",
    () => adminDb.service.create({ data: { tenantId, ...service, bufferAfterMinutes: -5 } }),
  ],
  [
    "services_valid_buffers",
    "intervalo de mais de um dia antes",
    () => adminDb.service.create({ data: { tenantId, ...service, bufferBeforeMinutes: 1441 } }),
  ],
  [
    "services_valid_buffers",
    "intervalo de mais de um dia depois",
    () => adminDb.service.create({ data: { tenantId, ...service, bufferAfterMinutes: 1441 } }),
  ],
  [
    "services_valid_advance",
    "nunca aceita agendamento",
    () => adminDb.service.create({ data: { tenantId, ...service, maxAdvanceDays: 0 } }),
  ],
  [
    "tenant_settings_valid_daily_message_limit",
    "teto diário baixo demais para mandar um código",
    () => adminDb.tenantSettings.update({ where: { tenantId }, data: { dailyMessageLimit: 1 } }),
  ],
  [
    "daily_messages_valid_counts",
    "mais códigos do que mensagens",
    () =>
      adminDb.dailyMessages.create({
        data: { tenantId, day: new Date("2027-04-05"), sent: 1, codes: 2 },
      }),
  ],
  [
    "tenants_valid_slug",
    "link público com espaço",
    () => adminDb.tenant.create({ data: { slug: "meu negocio", name: "Espaço" } }),
  ],
  [
    "tenants_known_timezone",
    "fuso em formato que só o Postgres entende",
    () =>
      adminDb.tenant.update({
        where: { id: tenantId },
        data: { timezone: "BRT3BRST,M10.3.0/0,M2.3.0/0" },
      }),
  ],
  [
    "tenant_settings_valid_values",
    "horários de zero em zero minutos",
    () => adminDb.tenantSettings.update({ where: { tenantId }, data: { slotStepMinutes: 0 } }),
  ],
  [
    "tenant_settings_valid_retention",
    "texto guardado por menos tempo do que a Meta insiste em entregar",
    () =>
      adminDb.tenantSettings.update({ where: { tenantId }, data: { messageRetentionDays: 29 } }),
  ],
  [
    "tenant_settings_valid_retention",
    "cadastro apagado antes de a pessoa ter tempo de voltar",
    () =>
      adminDb.tenantSettings.update({
        where: { tenantId },
        data: { inactiveCustomerRetentionDays: 89 },
      }),
  ],
  [
    "tenant_settings_valid_quiet_hours",
    "silêncio que começa às 24:00, que é a meia-noite do dia seguinte",
    () => adminDb.tenantSettings.update({ where: { tenantId }, data: { quietFromMinute: 1440 } }),
  ],
  [
    "ai_settings_valid_confidence",
    "limiares de confiança invertidos",
    () =>
      adminDb.aiSettings.update({
        where: { tenantId },
        data: { clarifyConfidence: 0.9, executeConfidence: 0.6 },
      }),
  ],
  [
    "users_normalized_email",
    "e-mail com maiúsculas",
    () =>
      adminDb.user.create({ data: { email: "Ana@Exemplo.test", name: "Ana", passwordHash: "x" } }),
  ],
  [
    "customers_valid_phone",
    "telefone fora do padrão internacional",
    () => adminDb.customer.create({ data: { tenantId, phone: "(11) 90000-0000" } }),
  ],
  [
    "customers_identified_or_anonymized",
    "cliente sem nada que o identifique",
    () => adminDb.customer.create({ data: { tenantId } }),
  ],
  [
    "customers_identified_or_anonymized",
    "anonimizado que ainda tem nome",
    () => adminDb.customer.create({ data: { tenantId, name: "Ana", anonymizedAt: startsAt } }),
  ],
  [
    "customers_identified_or_anonymized",
    "anonimizado que ainda tem o ID do WhatsApp",
    () =>
      adminDb.customer.create({
        data: { tenantId, whatsappUserId: "BR.123", anonymizedAt: startsAt },
      }),
  ],
  [
    "phone_verifications_valid_phone",
    "código para telefone inválido",
    () =>
      adminDb.phoneVerification.create({
        data: { tenantId, phone: "11900000000", codeHash: "x", expiresAt: startsAt },
      }),
  ],
  [
    "phone_verifications_session_after_code",
    "sessão aberta sem acertar o código",
    () =>
      adminDb.phoneVerification.updateMany({
        where: { tenantId },
        data: { sessionTokenHash: "x", sessionExpiresAt: startsAt },
      }),
  ],
  [
    "phone_verifications_session_after_code",
    "sessão que nunca vence",
    () =>
      adminDb.phoneVerification.updateMany({
        where: { tenantId },
        data: { consumedAt: startsAt, sessionTokenHash: "x" },
      }),
  ],
  [
    "reminder_rules_valid_offset",
    "lembrete depois do horário",
    () => adminDb.reminderRule.create({ data: { tenantId, minutesBefore: -60 } }),
  ],
  [
    "waitlist_entries_time_order",
    "janela de espera vazia",
    () =>
      adminDb.waitlistEntry.updateMany({
        where: { tenantId },
        data: { earliestAt: startsAt, latestAt: startsAt },
      }),
  ],
  [
    "waitlist_offers_time_order",
    "oferta de duração zero",
    () =>
      adminDb.waitlistOffer.updateMany({
        where: { tenantId },
        data: { startsAt, endsAt: startsAt },
      }),
  ],
  [
    "member_invites_normalized_email",
    "convite para e-mail com maiúsculas",
    () =>
      adminDb.memberInvite.create({
        data: { tenantId, email: "Ana@exemplo.test", role: "staff", expiresAt: startsAt },
      }),
  ],
  [
    "member_invites_one_outcome",
    "convite aceito e cancelado",
    () =>
      adminDb.memberInvite.updateMany({
        where: { tenantId },
        data: { acceptedAt: startsAt, revokedAt: startsAt },
      }),
  ],
  [
    "ready_answers_reachable",
    "resposta pronta que nenhuma palavra aciona",
    () => adminDb.readyAnswer.updateMany({ where: { tenantId }, data: { keywords: [] } }),
  ],
  [
    "messages_direction_matches_author",
    "mensagem recebida que não é do cliente",
    () => adminDb.message.updateMany({ where: { tenantId }, data: { authorType: "ai" } }),
  ],
  [
    "messages_direction_matches_author",
    "rascunho em nome do cliente",
    () => adminDb.message.updateMany({ where: { tenantId }, data: { status: "draft" } }),
  ],
];

describe("o banco recusa valores impossíveis", () => {
  it.each(refusals)("%s: %s", async (rule, _situation, write) => {
    await expectDatabaseError(write(), PG.checkViolation, rule);
  });

  it("toda regra de valor do banco tem um caso acima", async () => {
    const rules = await adminDb.$queryRaw<{ name: string }[]>`
      SELECT conname::text AS name FROM pg_constraint
      WHERE contype = 'c' AND connamespace = 'public'::regnamespace`;
    const covered = new Set(refusals.map(([rule]) => rule));
    expect(rules.map(({ name }) => name).filter((name) => !covered.has(name))).toEqual([]);
  });

  it("fuso que não existe", async () => {
    await expectDatabaseError(
      adminDb.tenant.update({ where: { id: tenantId }, data: { timezone: "America/Sao_Pualo" } }),
      PG.invalidParameter,
    );
  });
});

it("o banco aceita todo fuso que o código conhece", async () => {
  const { tenantId: id } = await createBusiness();
  for (const timezone of [...Intl.supportedValuesOf("timeZone"), "UTC"]) {
    await adminDb.tenant.update({ where: { id }, data: { timezone } });
  }
});

describe("cliente", () => {
  it.each(["name", "phone", "whatsappUserId"] as const)("basta ter %s", async (field) => {
    const value = field === "phone" ? uniquePhone() : `so-${field}`;
    const customer = await adminDb.customer.create({ data: { tenantId, [field]: value } });
    expect(customer[field]).toBe(value);
  });

  it.each(["phone", "whatsappUserId"] as const)(
    "não se repete com o mesmo %s no negócio",
    async (field) => {
      const data = { tenantId, [field]: field === "phone" ? uniquePhone() : "BR.repetido" };
      await adminDb.customer.create({ data });
      await expectDatabaseError(adminDb.customer.create({ data }), PG.uniqueViolation);
    },
  );
});

describe("um de cada vez", () => {
  it("o cliente tem uma conversa aberta por canal, e outra só depois de fechar", async () => {
    const { channelId, customerId, id } = await adminDb.conversation.findFirstOrThrow({
      where: { tenantId },
    });
    const open = () => adminDb.conversation.create({ data: { tenantId, channelId, customerId } });

    await expectDatabaseError(open(), PG.uniqueViolation, "conversations_one_open_per_customer");
    await adminDb.conversation.update({ where: { id }, data: { status: "closed" } });
    expect((await open()).status).toBe("automated");
  });

  it("cada e-mail tem um convite no ar por negócio, e outro só depois de aceito ou cancelado", async () => {
    const data = {
      tenantId,
      email: "bia@exemplo.test",
      role: "staff",
      expiresAt: startsAt,
    } as const;
    const invite = () => adminDb.memberInvite.create({ data });
    const { id } = await invite();

    await expectDatabaseError(invite(), PG.uniqueViolation, "member_invites_one_open_per_email");
    await adminDb.memberInvite.update({ where: { id }, data: { revokedAt: startsAt } });
    expect((await invite()).acceptedAt).toBeNull();
  });

  it("quem espera recebe uma oferta por vez", async () => {
    const { id, entryId } = await adminDb.waitlistOffer.findFirstOrThrow({ where: { tenantId } });
    const endsAt = addMinutes(startsAt, 30);
    const data = { tenantId, entryId, professionalId, startsAt, endsAt, expiresAt: startsAt };
    const offerAgain = () => adminDb.waitlistOffer.create({ data });

    await expectDatabaseError(
      offerAgain(),
      PG.uniqueViolation,
      "waitlist_offers_one_pending_per_entry",
    );
    await adminDb.waitlistOffer.update({ where: { id }, data: { status: "expired" } });
    expect((await offerAgain()).status).toBe("pending");
  });
});
