import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import type { MemberRole } from "@/generated/prisma/enums";
import { instantAt, localDate } from "@/lib/time";
import { hashPassword } from "@/server/modules/auth/passwords";
import { createPrismaClient } from "@/server/platform/db/connection";
import { DEMO_LOGINS, DEMO_PASSWORD } from "../prisma/seed";
import { isolatedEnv } from "../tests/support/isolated-env";

// A agenda do negócio de exemplo muda com o dia e com a hora, então não serve de gabarito.
// Aqui ficam os horários e as contas que os testes conferem: valem a qualquer momento.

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
    data: { slug: "e2e-vazio", name: "Salão Vazio" },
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
      data: { slug, name: "Clínica Quebrada", timezone: "Fuso/Inexistente" },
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

/**
 * Negócio aberto todo dia das 9h às 18h, com uma profissional, um serviço de 30 minutos e um
 * número de WhatsApp simulado, que tem o mesmo nome do slug.
 */
export async function createBookableBusiness() {
  const slug = `e2e-${randomUUID()}`;
  const owner = `${slug}@agendaia.test`;
  const priceCents = 50_00;
  const [tenantId, serviceId] = await withDatabase(async (prisma) => {
    const { id: tenantId } = await prisma.tenant.create({
      data: {
        slug,
        name: "Estúdio Aberto",
        settings: { create: {} },
        aiSettings: { create: {} },
        messagingChannels: { create: { provider: "fake", externalId: slug } },
      },
    });
    const { id: professionalId } = await prisma.professional.create({
      data: { tenantId, name: "Rita" },
    });
    const { id: serviceId } = await prisma.service.create({
      data: { tenantId, name: "Corte", durationMinutes: 30, priceCents },
    });
    await prisma.professionalService.create({ data: { tenantId, professionalId, serviceId } });
    const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      tenantId,
      weekday,
      startMinute: 540,
      endMinute: 1080,
    }));
    await prisma.businessHour.createMany({ data: everyDay });
    await prisma.professionalShift.createMany({
      data: everyDay.map((day) => ({ ...day, professionalId })),
    });
    await createAccount(prisma, tenantId, owner, "owner");
    return [tenantId, serviceId] as const;
  });
  return { slug, owner, tenantId, serviceId, priceCents };
}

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
