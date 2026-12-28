import { randomInt, randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { AppointmentStatus, MemberRole } from "@/generated/prisma/enums";
import { hashPassword } from "@/server/modules/auth/passwords";
import { createPrismaClient } from "@/server/platform/db/connection";

/**
 * Conexão do dono do banco, que não passa pelo isolamento: monta cenários e confere o
 * resultado. O que está sendo testado entra sempre por withTenant, withSystem ou rota.
 */
export const adminDb = createPrismaClient(process.env.DATABASE_ADMIN_URL ?? "");

export const PASSWORD = "uma-senha-qualquer";

const unique = (): string => randomUUID().slice(0, 8);

// Sorteado, e não pelo relógio: dois arquivos de teste começam quase no mesmo instante.
let nextPhone = randomInt(999_000_000);
export const uniquePhone = (): string => `+5511${String(nextPhone++).padStart(9, "0")}`;

export type BusinessFixture = Awaited<ReturnType<typeof createBusiness>>;

/** Um negócio com um profissional, um serviço de 30 min e um cliente. */
export async function createBusiness(overrides: Partial<Prisma.TenantCreateInput> = {}) {
  const tenant = await adminDb.tenant.create({
    data: {
      slug: `negocio-${unique()}`,
      name: "Negócio de teste",
      // Muitos testes usam o relógio de verdade e rodam a qualquer hora: sem silêncio noturno.
      settings: { create: { quietFromMinute: 0, quietUntilMinute: 0 } },
      aiSettings: { create: {} },
      ...overrides,
    },
  });
  const tenantId = tenant.id;
  const professional = await adminDb.professional.create({ data: { tenantId, name: "Rita" } });
  const service = await adminDb.service.create({
    data: { tenantId, name: "Corte", durationMinutes: 30, priceCents: 50_00 },
  });
  const customer = await createCustomer(tenantId);
  return { tenant, tenantId, professional, service, customer };
}

interface OpenBusinessOptions {
  /** Quantos profissionais atendem, contando com a Rita. */
  professionals?: number;
  service?: Partial<Prisma.ServiceUncheckedUpdateInput>;
  settings?: Prisma.TenantSettingsUncheckedUpdateInput;
}

export type OpenBusinessFixture = Awaited<ReturnType<typeof createOpenBusiness>>;

/**
 * Negócio pronto para receber agendamentos: todo dia das 9h às 18h, sem pausa, com todos os
 * profissionais fazendo o serviço. Lembra o cliente 24 h e 2 h antes.
 */
export async function createOpenBusiness(options: OpenBusinessOptions = {}) {
  const business = await createBusiness();
  const { tenantId } = business;
  const service = await adminDb.service.update({
    where: { id: business.service.id },
    data: options.service ?? {},
  });
  if (options.settings) {
    await adminDb.tenantSettings.update({ where: { tenantId }, data: options.settings });
  }

  const team = [business.professional];
  while (team.length < (options.professionals ?? 1)) {
    const name = `Profissional ${team.length + 1}`;
    team.push(await adminDb.professional.create({ data: { tenantId, name } }));
  }

  const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    tenantId,
    weekday,
    startMinute: 9 * 60,
    endMinute: 18 * 60,
  }));
  await adminDb.businessHour.createMany({ data: everyDay });
  for (const { id: professionalId } of team) {
    await adminDb.professionalShift.createMany({
      data: everyDay.map((day) => ({ ...day, professionalId })),
    });
    await adminDb.professionalService.create({
      data: { tenantId, professionalId, serviceId: service.id },
    });
  }
  await adminDb.reminderRule.createMany({
    data: [
      { tenantId, minutesBefore: 24 * 60, asksForConfirmation: true },
      { tenantId, minutesBefore: 2 * 60 },
    ],
  });
  const channel = await adminDb.messagingChannel.create({
    data: { tenantId, provider: "fake", externalId: `canal-${unique()}` },
  });
  return { ...business, service, team, channel };
}

/** Atende todo dia nestes horários, em vez de das 9h às 18h. */
export async function openAt(
  { tenantId, professional }: OpenBusinessFixture,
  ...spans: [opens: number, closes: number][]
) {
  const hours = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) =>
    spans.map(([opens, closes]) => ({
      tenantId,
      weekday,
      startMinute: opens * 60,
      endMinute: closes * 60,
    })),
  );
  await adminDb.businessHour.deleteMany({ where: { tenantId } });
  await adminDb.professionalShift.deleteMany({ where: { tenantId } });
  await adminDb.businessHour.createMany({ data: hours });
  await adminDb.professionalShift.createMany({
    data: hours.map((shift) => ({ ...shift, professionalId: professional.id })),
  });
}

/** Mais um cliente do negócio, com telefone próprio. */
export const createCustomer = (
  tenantId: string,
  data: Partial<Prisma.CustomerUncheckedCreateInput> = {},
) =>
  adminDb.customer.create({ data: { tenantId, name: "Cliente", phone: uniquePhone(), ...data } });

interface MemberOptions {
  role?: MemberRole;
  professionalId?: string;
  canViewAllSchedules?: boolean;
  createdAt?: Date;
  /** Para vincular a mesma pessoa a mais de um negócio. */
  userId?: string;
}

let sharedPasswordHash: Promise<string> | undefined;

export async function createMember(tenantId: string, { userId, ...options }: MemberOptions = {}) {
  sharedPasswordHash ??= hashPassword(PASSWORD);
  const user = userId
    ? await adminDb.user.findUniqueOrThrow({ where: { id: userId } })
    : await adminDb.user.create({
        data: {
          email: `pessoa-${unique()}@exemplo.test`,
          name: "Pessoa",
          passwordHash: await sharedPasswordHash,
        },
      });
  const membership = await adminDb.membership.create({
    data: { tenantId, userId: user.id, role: "owner", ...options },
  });
  return { user, membership };
}

interface AppointmentOptions {
  startsAt: Date;
  minutes?: number;
  bufferBefore?: number;
  bufferAfter?: number;
  status?: AppointmentStatus;
  professionalId?: string;
}

/** Os dados de um agendamento válido para o negócio. */
export function appointmentData(
  { tenantId, professional, service, customer }: BusinessFixture,
  options: AppointmentOptions,
): Prisma.AppointmentUncheckedCreateInput {
  const { startsAt, minutes = 30, bufferBefore = 0, bufferAfter = 0 } = options;
  const endsAt = addMinutes(startsAt, minutes);
  return {
    tenantId,
    professionalId: options.professionalId ?? professional.id,
    serviceId: service.id,
    customerId: customer.id,
    status: options.status ?? "confirmed",
    source: "panel",
    startsAt,
    endsAt,
    blockedFrom: addMinutes(startsAt, -bufferBefore),
    blockedUntil: addMinutes(endsAt, bufferAfter),
    priceCents: service.priceCents,
  };
}

export const addMinutes = (instant: Date, minutes: number): Date =>
  new Date(instant.getTime() + minutes * 60_000);

/** Negócio com ao menos uma linha em cada tabela que tem tenant_id. */
export async function createBusinessWithEverything(): Promise<BusinessFixture> {
  const business = await createBusiness();
  const { tenantId, professional, service, customer } = business;
  const professionalId = professional.id;
  const startsAt = new Date("2027-03-01T12:00:00Z");
  const endsAt = addMinutes(startsAt, 30);
  const interval = { weekday: 1, startMinute: 540, endMinute: 1080 };

  const { user } = await createMember(tenantId);
  await adminDb.session.create({
    data: { tenantId, userId: user.id, tokenHash: randomUUID(), expiresAt: endsAt },
  });
  await adminDb.businessHour.create({ data: { tenantId, ...interval } });
  await adminDb.businessClosure.create({
    data: { tenantId, date: new Date("2027-12-25"), kind: "holiday", name: "Natal" },
  });
  await adminDb.professionalShift.create({ data: { tenantId, professionalId, ...interval } });
  await adminDb.professionalBreak.create({ data: { tenantId, professionalId, ...interval } });
  await adminDb.professionalService.create({
    data: { tenantId, professionalId, serviceId: service.id },
  });
  await adminDb.timeBlock.create({ data: { tenantId, professionalId, startsAt, endsAt } });
  await adminDb.phoneVerification.create({
    data: { tenantId, phone: uniquePhone(), codeHash: "hash", expiresAt: endsAt },
  });

  const appointment = await adminDb.appointment.create({
    data: appointmentData(business, { startsAt }),
  });
  await adminDb.auditLog.create({
    data: {
      tenantId,
      entityType: "appointment",
      entityId: appointment.id,
      action: "created",
      actorType: "system",
    },
  });
  await adminDb.reminderRule.create({ data: { tenantId, minutesBefore: 120 } });
  await adminDb.reminder.create({
    data: { tenantId, appointmentId: appointment.id, minutesBefore: 120, dueAt: startsAt },
  });
  const entry = await adminDb.waitlistEntry.create({
    data: {
      tenantId,
      customerId: customer.id,
      serviceId: service.id,
      earliestAt: startsAt,
      latestAt: endsAt,
    },
  });
  await adminDb.waitlistOffer.create({
    data: { tenantId, entryId: entry.id, professionalId, startsAt, endsAt, expiresAt: startsAt },
  });

  const channel = await adminDb.messagingChannel.create({
    data: { tenantId, provider: "fake", externalId: `canal-${unique()}` },
  });
  const conversation = await adminDb.conversation.create({
    data: { tenantId, channelId: channel.id, customerId: customer.id },
  });
  const message = await adminDb.message.create({
    data: {
      tenantId,
      conversationId: conversation.id,
      direction: "inbound",
      status: "received",
      authorType: "customer",
      body: "Quero marcar um horário",
    },
  });
  await adminDb.aiRun.create({
    data: {
      tenantId,
      conversationId: conversation.id,
      messageId: message.id,
      provider: "fake",
      model: "fake",
      promptVersion: "v1",
      status: "succeeded",
      latencyMs: 10,
    },
  });
  await adminDb.dailyMessages.create({ data: { tenantId, day: new Date("2027-03-01") } });
  await adminDb.readyAnswer.create({
    data: { tenantId, title: "Estacionamento", keywords: ["estacionamento"], answer: "Temos." },
  });
  await adminDb.memberInvite.create({
    data: { tenantId, email: `${unique()}@exemplo.test`, role: "staff", expiresAt: endsAt },
  });
  await adminDb.outboxEvent.create({
    data: { tenantId, type: "appointment.created", payload: {}, dedupeKey: unique() },
  });
  await adminDb.idempotencyKey.create({
    data: { tenantId, scope: "teste", key: unique(), requestHash: "hash", expiresAt: endsAt },
  });
  return business;
}
