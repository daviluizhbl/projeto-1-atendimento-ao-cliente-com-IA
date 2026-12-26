import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Prisma, PrismaClient, Professional, Service } from "@/generated/prisma/client";
import type { AppointmentStatus } from "@/generated/prisma/enums";
import { instantAt, localDate } from "@/lib/time";
import { hashPassword } from "@/server/modules/auth/passwords";
import { createPrismaClient } from "@/server/platform/db/connection";
import { seedConversations } from "./seed-conversations";

// Negócio de exemplo: uma barbearia com a agenda cheia de uma semana atrás até a próxima.
// Tudo aqui é fictício. Os telefones usam uma faixa claramente falsa (+55 11 90000-00NN).

const SLUG = "barbearia-do-largo";
const TIMEZONE = "America/Sao_Paulo";
const DAYS_AROUND_TODAY = 7;

/** Pública, está no README. Por isso o seed só roda em banco local. */
export const DEMO_PASSWORD = "agendaia-dev-123";

export const DEMO_LOGINS = {
  owner: "owner@agendaia.test",
  admin: "admin@agendaia.test",
  /** Só vê a própria agenda. */
  staff: "rafael@agendaia.test",
  /** Staff com permissão para ver a agenda de todos. */
  staffWhoSeesAll: "diego@agendaia.test",
} as const;

const SERVICES = [
  { name: "Corte masculino", durationMinutes: 30, priceCents: 45_00 },
  { name: "Barba completa", durationMinutes: 30, priceCents: 35_00 },
  { name: "Corte + barba", durationMinutes: 60, priceCents: 70_00 },
  { name: "Corte infantil", durationMinutes: 30, priceCents: 40_00 },
  { name: "Sobrancelha", durationMinutes: 15, priceCents: 20_00 },
  { name: "Platinado", durationMinutes: 120, priceCents: 180_00, bufferAfterMinutes: 10 },
];

const PROFESSIONALS = [
  {
    name: "Rafael Costa",
    services: ["Corte masculino", "Corte + barba", "Barba completa", "Corte infantil"],
    shift: { startMinute: 9 * 60, endMinute: 18 * 60 },
    lunch: { startMinute: 12 * 60, endMinute: 13 * 60 },
  },
  {
    name: "Diego Martins",
    services: ["Corte + barba", "Corte masculino", "Platinado", "Barba completa"],
    shift: { startMinute: 9 * 60 + 30, endMinute: 19 * 60 },
    lunch: { startMinute: 12 * 60 + 30, endMinute: 13 * 60 + 30 },
  },
  {
    name: "Bruno Almeida",
    services: ["Sobrancelha", "Corte infantil", "Corte masculino", "Platinado"],
    shift: { startMinute: 10 * 60, endMinute: 20 * 60 },
    lunch: { startMinute: 13 * 60, endMinute: 14 * 60 },
  },
];

const BUSINESS_HOURS = { startMinute: 9 * 60, endMinute: 20 * 60 };
const SUNDAY = 0;
const SUNDAY_CLOSING_MINUTE = 14 * 60;

// Sem nome = quem só mandou mensagem e ainda não se apresentou.
const CUSTOMERS = [
  ...["Ana Beatriz Lima", "Carlos Henrique Souza", "Fernanda Rocha", "Gustavo Pires"],
  ...["Helena Castro", "Igor Nascimento", "João Pedro Alves", "Larissa Mendes"],
  ...["Marcelo Tavares", "Natália Ribeiro", "Otávio Barros", "Paulo Sérgio Dias"],
  ...["Renata Vieira", "Samuel Teixeira", "Tiago Moraes", "Vanessa Cardoso"],
  ...["Wagner Freitas", "Yasmin Correia", "André Luiz Campos", "Bruna Siqueira"],
  ...["Caio Fontes", "Débora Nunes", "Eduardo Prado", null],
];

/** O que o robô sabe responder além de preço e horário. Palavras como `plain` as deixa. */
const READY_ANSWERS = [
  {
    title: "Estacionamento",
    // Só "vaga" chamaria também quem pergunta por um horário.
    keywords: ["estacionamento", "estacionar", "vaga de carro", "vaga para carro"],
    answer: "Temos convênio com o estacionamento ao lado: a primeira hora é por nossa conta.",
  },
  {
    title: "Atraso",
    keywords: ["atraso", "atrasar", "atrasado", "atrasada"],
    answer: "Esperamos até 10 minutos. Depois disso, a gente remarca para não atrasar os outros.",
  },
];

const FIXED_HOLIDAYS = [
  { monthDay: "01-01", name: "Confraternização Universal" },
  { monthDay: "04-21", name: "Tiradentes" },
  { monthDay: "05-01", name: "Dia do Trabalho" },
  { monthDay: "09-07", name: "Independência do Brasil" },
  { monthDay: "10-12", name: "Nossa Senhora Aparecida" },
  { monthDay: "11-02", name: "Finados" },
  { monthDay: "11-15", name: "Proclamação da República" },
  { monthDay: "12-25", name: "Natal" },
];

/** Apaga e recria o negócio de exemplo. Não toca em nenhum outro. */
export async function seedDemo(prisma: PrismaClient, now = new Date()): Promise<void> {
  // Por qualquer endereço que já tenha usado: ele pode ter sido trocado pelo painel.
  await prisma.tenant.deleteMany({ where: { slugs: { some: { slug: SLUG } } } });
  const demoUsers = { email: { in: Object.values(DEMO_LOGINS) } };
  // Alguém pode tê-los convidado para outro negócio, e um login com vínculo não se apaga.
  await prisma.membership.deleteMany({ where: { user: demoUsers } });
  await prisma.user.deleteMany({ where: demoUsers });

  const today = localDate(now, TIMEZONE);
  const holidays = upcomingHolidays(today);

  const { id: tenantId, messagingChannels } = await prisma.tenant.create({
    data: {
      slug: SLUG,
      name: "Barbearia do Largo",
      phone: "+551190000000",
      address: "Rua do Largo, 120, Centro",
      paymentMethods: "Pix, cartão de débito ou crédito e dinheiro",
      timezone: TIMEZONE,
      settings: { create: {} },
      aiSettings: { create: { assistantName: "Lara", tone: "descontraído e direto" } },
      businessHours: { create: weekdays().map((weekday) => openingHours(weekday)) },
      closures: { create: holidays.map((day) => ({ ...day, date: new Date(day.date) })) },
      reminderRules: {
        create: [{ minutesBefore: 24 * 60, asksForConfirmation: true }, { minutesBefore: 2 * 60 }],
      },
      messagingChannels: { create: { provider: "fake", externalId: `fake-${SLUG}` } },
      readyAnswers: { create: READY_ANSWERS },
    },
    select: { id: true, messagingChannels: { select: { id: true } } },
  });

  const services = await prisma.service.createManyAndReturn({
    data: SERVICES.map((service) => ({ ...service, tenantId })),
  });
  const customers = await prisma.customer.createManyAndReturn({
    data: CUSTOMERS.map((name, index) => ({
      tenantId,
      name,
      phone: `+55119000000${String(index + 1).padStart(2, "0")}`,
    })),
  });

  const professionals: Professional[] = [];
  const appointments: Prisma.AppointmentCreateManyInput[] = [];
  for (const [index, template] of PROFESSIONALS.entries()) {
    // A folga cai nos próximos dias, nunca hoje: o painel abre com os três atendendo.
    const dayOff = (weekdayOf(today) + 2 + index) % 7;
    const professional = await createProfessional(prisma, tenantId, template, services, dayOff);
    professionals.push(professional);

    for (let offset = -DAYS_AROUND_TODAY; offset <= DAYS_AROUND_TODAY; offset++) {
      const date = addDaysTo(today, offset);
      const isHoliday = holidays.some((holiday) => holiday.date === date);
      if (weekdayOf(date) === dayOff || isHoliday) continue;

      const visits = fillDay(template, weekdayOf(date), offset + DAYS_AROUND_TODAY + index);
      for (const [position, visit] of visits.entries()) {
        const service = services.find(({ name }) => name === visit.serviceName);
        // Oito clientes por profissional: ninguém aparece duas vezes no mesmo dia.
        const customer = customers.at((offset * 5 + index * 8 + position) % customers.length);
        if (!service || !customer) continue;
        appointments.push({
          tenantId,
          professionalId: professional.id,
          customerId: customer.id,
          ...bookingOf(service, instantAt(date, visit.startMinute, TIMEZONE), now, position),
        });
      }
    }
  }
  await prisma.appointment.createMany({ data: appointments });
  const ownerId = await createTeam(prisma, tenantId, professionals);
  const [channel] = messagingChannels;
  if (!channel) return;
  await seedConversations(prisma, {
    tenantId,
    channelId: channel.id,
    customerIds: customers.map(({ id }) => id),
    memberId: ownerId,
    now,
  });
}

async function createProfessional(
  prisma: PrismaClient,
  tenantId: string,
  template: (typeof PROFESSIONALS)[number],
  services: Service[],
  dayOff: number,
): Promise<Professional> {
  const workdays = weekdays().filter((weekday) => weekday !== dayOff);
  return prisma.professional.create({
    data: {
      tenantId,
      name: template.name,
      shifts: { create: workdays.map((weekday) => ({ weekday, ...shiftOn(template, weekday) })) },
      breaks: {
        create: workdays
          .filter((weekday) => weekday !== SUNDAY)
          .map((weekday) => ({ weekday, ...template.lunch, label: "Almoço" })),
      },
      services: {
        create: services
          .filter(({ name }) => template.services.includes(name))
          .map(({ id }) => ({ serviceId: id })),
      },
    },
  });
}

/** Devolve o vínculo do dono. */
async function createTeam(
  prisma: PrismaClient,
  tenantId: string,
  [rafael, diego]: Professional[],
): Promise<string> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const team = [
    { email: DEMO_LOGINS.owner, name: "Marina Duarte", role: "owner" },
    { email: DEMO_LOGINS.admin, name: "Paula Nogueira", role: "admin" },
    { email: DEMO_LOGINS.staff, name: "Rafael Costa", role: "staff", professionalId: rafael?.id },
    {
      email: DEMO_LOGINS.staffWhoSeesAll,
      name: "Diego Martins",
      role: "staff",
      professionalId: diego?.id,
      canViewAllSchedules: true,
    },
  ] as const;

  for (const { email, name, ...membership } of team) {
    await prisma.user.create({
      data: { email, name, passwordHash, memberships: { create: { tenantId, ...membership } } },
    });
  }
  const { id } = await prisma.membership.findFirstOrThrow({ where: { tenantId, role: "owner" } });
  return id;
}

// ─────────────────────────────── Agenda fictícia ───────────────────────────────

interface Visit {
  serviceName: string;
  startMinute: number;
}

/** Preenche o turno com serviços em sequência e alguns respiros, sem invadir o almoço. */
function fillDay(
  template: (typeof PROFESSIONALS)[number],
  weekday: number,
  variation: number,
): Visit[] {
  const restMinutes = [0, 30, 0, 45, 15];
  const shift = shiftOn(template, weekday);
  const visits: Visit[] = [];
  let cursor = shift.startMinute;

  for (let turn = variation; visits.length < 8; turn++) {
    const serviceName = pick(template.services, turn);
    const service = SERVICES.find(({ name }) => name === serviceName);
    if (!service) break;

    const occupied = service.durationMinutes + (service.bufferAfterMinutes ?? 0);
    let start = cursor + pick(restMinutes, turn);
    const crossesLunch =
      weekday !== SUNDAY &&
      start < template.lunch.endMinute &&
      start + occupied > template.lunch.startMinute;
    if (crossesLunch) start = template.lunch.endMinute;
    if (start + occupied > shift.endMinute) break;

    visits.push({ serviceName, startMinute: start });
    cursor = Math.ceil((start + occupied) / 15) * 15;
  }
  return visits;
}

function bookingOf(service: Service, startsAt: Date, now: Date, position: number) {
  const endsAt = addMinutesTo(startsAt, service.durationMinutes);
  return {
    serviceId: service.id,
    priceCents: service.priceCents,
    status: statusOf(endsAt, now, position),
    source: pick(["whatsapp", "public_page", "whatsapp", "panel"] as const, position),
    startsAt,
    endsAt,
    blockedFrom: addMinutesTo(startsAt, -service.bufferBeforeMinutes),
    blockedUntil: addMinutesTo(endsAt, service.bufferAfterMinutes),
  };
}

function statusOf(endsAt: Date, now: Date, position: number): AppointmentStatus {
  if (position === 4) return "cancelled";
  if (endsAt > now) return position % 3 === 1 ? "pending_confirmation" : "confirmed";
  return position === 2 ? "no_show" : "completed";
}

// ──────────────────────────────── Calendário ────────────────────────────────

const weekdays = (): number[] => [0, 1, 2, 3, 4, 5, 6];

const closingMinute = (weekday: number, usual: number): number =>
  weekday === SUNDAY ? SUNDAY_CLOSING_MINUTE : usual;

const openingHours = (weekday: number) => ({
  weekday,
  startMinute: BUSINESS_HOURS.startMinute,
  endMinute: closingMinute(weekday, BUSINESS_HOURS.endMinute),
});

const shiftOn = ({ shift }: (typeof PROFESSIONALS)[number], weekday: number) => ({
  startMinute: shift.startMinute,
  endMinute: closingMinute(weekday, shift.endMinute),
});

/** Feriados de data fixa dos próximos 12 meses. Hoje nunca é feriado: o painel ficaria vazio. */
function upcomingHolidays(today: string) {
  const year = Number(today.slice(0, 4));
  return [year, year + 1]
    .flatMap((y) =>
      FIXED_HOLIDAYS.map(({ monthDay, name }) => ({ date: `${y}-${monthDay}`, name })),
    )
    .filter(({ date }) => date > today && date <= addDaysTo(today, 365))
    .map((holiday) => ({ ...holiday, kind: "holiday" as const }));
}

const asUtc = (date: string): Date => new Date(`${date}T00:00:00Z`);

const weekdayOf = (date: string): number => asUtc(date).getUTCDay();

const addDaysTo = (date: string, days: number): string =>
  addMinutesTo(asUtc(date), days * 24 * 60)
    .toISOString()
    .slice(0, 10);

const addMinutesTo = (instant: Date, minutes: number): Date =>
  new Date(instant.getTime() + minutes * 60_000);

function pick<T>(items: readonly T[], index: number): T {
  return items[index % items.length] as T;
}

// ─────────────────────────────── Linha de comando ───────────────────────────────

/** A senha é pública: nunca pode criar conta em um banco que não seja o da própria máquina. */
export function assertLocalDatabase(url: string): void {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("O seed cria contas com senha pública e só roda em banco local.");
  }
}

async function main(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error("Defina DATABASE_ADMIN_URL (veja .env.example).");
  assertLocalDatabase(url);

  const prisma = createPrismaClient(url);
  try {
    await seedDemo(prisma);
  } finally {
    await prisma.$disconnect();
  }
  console.log(`Negócio de exemplo pronto. Entre com ${DEMO_LOGINS.owner} / ${DEMO_PASSWORD}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
