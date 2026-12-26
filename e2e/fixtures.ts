import { randomInt, randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import type { PrismaClient } from "@/generated/prisma/client";
import type {
  AppointmentStatus,
  ConversationCategory,
  ConversationPriority,
  MemberRole,
} from "@/generated/prisma/enums";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import { hashPassword } from "@/server/modules/auth/passwords";
import { createToken, sha256 } from "@/server/platform/crypto";
import { createPrismaClient } from "@/server/platform/db/connection";
import { DEMO_LOGINS, DEMO_PASSWORD } from "../prisma/seed";
import { isolatedEnv } from "../tests/support/isolated-env";

// A agenda do negócio de exemplo muda com o dia e com a hora, então não serve de gabarito.
// Aqui ficam os horários e as contas que os testes conferem: valem a qualquer momento.

export const TIMEZONE = "America/Sao_Paulo";
/** Depois de amanhã: sempre no futuro, com folga para qualquer antecedência. */
export const DAY = addDaysToDate(localDate(new Date(), TIMEZONE), 2);

const rafael = DEMO_LOGINS.staff;
const diego = DEMO_LOGINS.staffWhoSeesAll;

/** Horários antes das 09:00, quando começa o primeiro turno do negócio de exemplo. */
const EARLY_SLOTS = [
  { login: rafael, minute: 360, status: "confirmed", customer: "Cliente do Rafael" },
  { login: rafael, minute: 390, status: "pending_confirmation", customer: "Cliente a confirmar" },
  { login: rafael, minute: 420, status: "completed", customer: "Cliente atendido" },
  { login: rafael, minute: 450, status: "no_show", customer: "Cliente que faltou" },
  { login: rafael, minute: 480, status: "cancelled", customer: null },
  { login: diego, minute: 360, status: "confirmed", customer: "Cliente do Diego" },
] as const;

export const EARLY_SERVICE = "Serviço de teste";
const EARLY_SERVICE_MINUTES = 30;

/** Nascem junto com todo negócio, com os valores padrão. */
const SETTINGS = { settings: { create: {} }, aiSettings: { create: {} } };

/** Contas de um negócio sem nenhum agendamento, com a mesma senha das de exemplo. */
export const EMPTY_BUSINESS_LOGINS = {
  owner: "vazio@agendaia.test",
  /** Equipe sem profissional ligado: não tem agenda para ver. */
  unlinkedStaff: "sem-agenda@agendaia.test",
} as const;

/** Entra como dono do banco dos E2E, para preparar dados sem passar pelo app. */
export async function withDatabase<T>(run: (prisma: PrismaClient) => Promise<T>): Promise<T> {
  const prisma = createPrismaClient(isolatedEnv("e2e").DATABASE_ADMIN_URL);
  try {
    return await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

export async function seedFixtures(prisma: PrismaClient): Promise<void> {
  await bookEarlySlots(prisma);
  // Só no banco dos E2E: createBrokenBusiness precisa do fuso que esta regra recusaria.
  await prisma.$executeRaw`ALTER TABLE tenants DROP CONSTRAINT tenants_known_timezone`;

  const { id: tenantId } = await prisma.tenant.create({
    data: { slug: "e2e-vazio", name: "Salão Vazio", ...SETTINGS },
  });
  await createAccount(prisma, tenantId, EMPTY_BUSINESS_LOGINS.owner, "owner");
  await createAccount(prisma, tenantId, EMPTY_BUSINESS_LOGINS.unlinkedStaff, "staff");
}

/** Negócio com um fuso que não existe: a página dele quebra no servidor até `repair`. */
export async function createBrokenBusiness() {
  const slug = `e2e-${randomUUID()}`;
  const login = `${slug}@agendaia.test`;
  await withDatabase(async (prisma) => {
    const { id: tenantId } = await prisma.tenant.create({
      data: { slug, name: "Clínica Quebrada", timezone: "Fuso/Inexistente", ...SETTINGS },
    });
    await createAccount(prisma, tenantId, login, "staff");
  });

  const repair = () =>
    withDatabase((prisma) =>
      prisma.tenant.update({ where: { slug }, data: { timezone: "America/Sao_Paulo" } }),
    );
  return { login, repair };
}

export type BookableBusiness = Awaited<ReturnType<typeof createBookableBusiness>>;

interface BusinessOptions {
  name?: string;
  team?: string[];
  /** Outros serviços, além do corte. */
  services?: string[];
}

/**
 * Negócio aberto todo dia das 9h às 18h, com um serviço de 30 minutos que a equipe toda faz e
 * um número de WhatsApp simulado, que tem o mesmo nome do slug.
 */
export async function createBookableBusiness({
  name = "Estúdio Aberto",
  team = ["Rita"],
  services = [],
}: BusinessOptions = {}) {
  const slug = `e2e-${randomUUID()}`;
  const owner = `${slug}@agendaia.test`;
  const priceCents = 50_00;
  const created = await withDatabase(async (prisma) => {
    const { id: tenantId } = await prisma.tenant.create({
      data: {
        slug,
        name,
        phone: "+551133334444",
        ...SETTINGS,
        messagingChannels: { create: { provider: "fake", externalId: slug } },
      },
    });
    const serviceIds: string[] = [];
    for (const service of ["Corte", ...services]) {
      const { id } = await prisma.service.create({
        data: { tenantId, name: service, durationMinutes: 30, priceCents },
      });
      serviceIds.push(id);
    }
    const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      tenantId,
      weekday,
      startMinute: 540,
      endMinute: 1080,
    }));
    await prisma.businessHour.createMany({ data: everyDay });
    const professionalIds: string[] = [];
    for (const professional of team) {
      const { id: professionalId } = await prisma.professional.create({
        data: { tenantId, name: professional },
      });
      professionalIds.push(professionalId);
      await prisma.professionalService.createMany({
        data: serviceIds.map((serviceId) => ({ tenantId, professionalId, serviceId })),
      });
      await prisma.professionalShift.createMany({
        data: everyDay.map((day) => ({ ...day, professionalId })),
      });
    }
    await createAccount(prisma, tenantId, owner, "owner");
    return { tenantId, serviceId: serviceIds[0] ?? "", professionalIds };
  });
  return { slug, owner, priceCents, ...created };
}

/**
 * Muda o negócio de lugar. É como o dia vira no meio de um teste: o relógio do servidor não anda,
 * mas entre Pago Pago e Kiritimati a data é sempre outra. Num fuso que não existe, a página quebra.
 */
export const moveTo = (
  { tenantId }: BookableBusiness,
  timezone: "Pacific/Pago_Pago" | "Pacific/Kiritimati" | "Fuso/Inexistente" | typeof TIMEZONE,
) =>
  withDatabase((prisma) => prisma.tenant.update({ where: { id: tenantId }, data: { timezone } }));

interface Booked {
  startsAt: Date;
  minutes?: number;
  customer: string;
  status?: AppointmentStatus;
}

/** Um horário que já estava marcado, com quem é da equipe há mais tempo. */
export const bookFor = (
  { tenantId, serviceId, professionalIds, priceCents }: BookableBusiness,
  { startsAt, minutes = 30, customer, status = "confirmed" }: Booked,
) =>
  withDatabase(async (prisma) => {
    const [professionalId = ""] = professionalIds;
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
    const { id: customerId } = await prisma.customer.create({
      data: { tenantId, name: customer },
    });
    await prisma.appointment.create({
      data: {
        ...{ tenantId, serviceId, professionalId, customerId, status, priceCents },
        ...{ startsAt, endsAt, blockedFrom: startsAt, blockedUntil: endsAt },
        source: "panel",
      },
    });
  });

interface Waiting {
  customer: string;
  text: string;
  category?: ConversationCategory;
  priority?: ConversationPriority;
  /** O que a IA sugeriu responder. */
  draft?: string;
}

/** Uma conversa em que o robô parou e chamou a equipe agora mesmo. */
export const callTeam = (
  { tenantId }: BookableBusiness,
  { customer, text, category = "suporte", priority = "media", draft }: Waiting,
) =>
  withDatabase(async (prisma) => {
    const channel = await prisma.messagingChannel.findFirstOrThrow({ where: { tenantId } });
    const { id: customerId } = await prisma.customer.create({
      data: { tenantId, name: customer, phone: `+55119${randomInt(60_000_000, 99_999_999)}` },
    });
    const { id: conversationId } = await prisma.conversation.create({
      data: {
        ...{ tenantId, customerId, category, priority },
        channelId: channel.id,
        status: "waiting_human",
        lastMessageAt: new Date(),
      },
    });
    const received = { direction: "inbound", status: "received", authorType: "customer" } as const;
    await prisma.message.create({
      data: { ...received, tenantId, conversationId, body: text, handledAt: new Date() },
    });
    if (draft) await createDraft(prisma, tenantId, conversationId, draft);
    await prisma.auditLog.create({
      data: {
        tenantId,
        entityType: "conversation",
        entityId: conversationId,
        action: "handed_over",
        actorType: "system",
        after: { reason: "requested", category, priority },
      },
    });
    return conversationId;
  });

/** O cliente escreve de novo, e o robô, com a equipe na conversa, já leu e ficou calado. */
export const writeAs = (
  { tenantId }: BookableBusiness,
  conversationId: string,
  text: string,
): Promise<{ id: string }> =>
  withDatabase((prisma) =>
    prisma.message.create({
      data: {
        ...{ tenantId, conversationId, body: text, handledAt: new Date() },
        ...{ direction: "inbound", status: "received", authorType: "customer" },
      },
      select: { id: true },
    }),
  );

const createDraft = (
  prisma: PrismaClient,
  tenantId: string,
  conversationId: string,
  body: string,
) =>
  prisma.message.create({
    data: {
      ...{ tenantId, conversationId, body },
      ...{ direction: "outbound", status: "draft", authorType: "ai" },
    },
  });

/** O robô chamou a equipe de novo, com outra sugestão no lugar da anterior. */
export const suggest = (
  { tenantId }: BookableBusiness,
  conversationId: string,
  text: string,
): Promise<unknown> =>
  withDatabase(async (prisma) => {
    await prisma.message.updateMany({
      where: { conversationId, status: "draft" },
      data: { status: "discarded" },
    });
    await createDraft(prisma, tenantId, conversationId, text);
  });

/** Uma conta de profissional: mexe só na própria agenda e vê também a dos outros. */
export async function hire({ slug, tenantId }: BookableBusiness, professionalId?: string) {
  const email = `equipe-${slug}@agendaia.test`;
  await withDatabase(async (prisma) => {
    await createAccount(prisma, tenantId, email, "staff");
    await prisma.membership.updateMany({
      where: { tenantId, user: { email } },
      data: { professionalId, canViewAllSchedules: true },
    });
  });
  return email;
}

/** A mesma pessoa passa a mandar também neste negócio. */
export const joinTeam = ({ tenantId }: BookableBusiness, email: string) =>
  withDatabase(async (prisma) => {
    const { id: userId } = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.membership.create({ data: { tenantId, userId, role: "owner" } });
  });

/** Códigos que "chegaram" a telefones novos. O de verdade só sai na mensagem, nunca na API. */
export async function deliverCodes({ tenantId }: BookableBusiness, code: string, count: number) {
  const codeHash = await hashPassword(code);
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const sent = await withDatabase((prisma) =>
    prisma.phoneVerification.createManyAndReturn({
      data: Array.from({ length: count }, (_, index) => ({
        tenantId,
        phone: `+55119${String(80_000_000 + index)}`,
        codeHash,
        expiresAt,
      })),
      select: { id: true },
    }),
  );
  return sent.map(({ id }) => id);
}

/** Troca o código que foi pedido por um conhecido: o de verdade só sai na mensagem. */
export async function knowCode(verificationId: string, code: string): Promise<void> {
  const codeHash = await hashPassword(code);
  await withDatabase((prisma) =>
    prisma.phoneVerification.update({ where: { id: verificationId }, data: { codeHash } }),
  );
}

/** O link que "chegou" por e-mail. Pelo mesmo motivo, com um token conhecido no lugar. */
export async function linkFromEmail(kind: "convite" | "redefinir-senha", email: string) {
  const token = createToken();
  const data = { tokenHash: sha256(token) };
  const replaceToken = async () => {
    const { count } = await withDatabase((prisma) =>
      kind === "convite"
        ? prisma.memberInvite.updateMany({ where: { email, tokenHash: { not: null } }, data })
        : prisma.passwordReset.updateMany({ where: { user: { email }, usedAt: null }, data }),
    );
    return count;
  };
  // A página responde sem esperar o e-mail sair.
  await expect.poll(replaceToken).toBe(1);
  return `/${kind}#${token}`;
}

async function createAccount(
  prisma: PrismaClient,
  tenantId: string,
  email: string,
  role: MemberRole,
): Promise<void> {
  await prisma.user.create({
    data: {
      email,
      name: "Conta de teste",
      passwordHash: await hashPassword(DEMO_PASSWORD),
      memberships: { create: { tenantId, role } },
    },
  });
}

async function bookEarlySlots(prisma: PrismaClient): Promise<void> {
  const { id: tenantId, timezone } = await prisma.tenant.findFirstOrThrow({
    where: { memberships: { some: { user: { email: rafael } } } },
  });
  const { id: serviceId } = await prisma.service.create({
    data: {
      tenantId,
      name: EARLY_SERVICE,
      durationMinutes: EARLY_SERVICE_MINUTES,
      priceCents: 0,
    },
  });
  // Hoje e amanhã: os testes continuam valendo se rodarem na virada do dia.
  const now = Date.now();
  const dates = [now, now + 24 * 60 * 60_000].map((ms) => localDate(new Date(ms), timezone));

  for (const [index, { login, minute, status, customer }] of EARLY_SLOTS.entries()) {
    const { professionalId } = await prisma.membership.findFirstOrThrow({
      where: { user: { email: login } },
    });
    if (!professionalId) throw new Error(`${login} deveria estar ligado a um profissional.`);
    const { id: customerId } = await prisma.customer.create({
      data: { tenantId, name: customer, phone: `+551190000010${index}` },
    });

    for (const date of dates) {
      const startsAt = instantAt(date, minute, timezone);
      const endsAt = instantAt(date, minute + EARLY_SERVICE_MINUTES, timezone);
      await prisma.appointment.create({
        data: {
          tenantId,
          professionalId,
          customerId,
          serviceId,
          status,
          source: "panel",
          priceCents: 0,
          startsAt,
          endsAt,
          blockedFrom: startsAt,
          blockedUntil: endsAt,
        },
      });
    }
  }
}
