import { addDaysToDate, datesBetween, instantAt, weekdayOf } from "@/lib/time";
import type { MemoryDb } from "./memory-db.ts";

// O negócio de mentira da demonstração: a barbearia do seed do AgendaIA, com a agenda das
// próximas semanas. Tudo é fictício, e o telefone é de uma faixa que não existe.

export const TIMEZONE = "America/Sao_Paulo";
/** Até onde a agenda vem com horários ocupados. */
export const DAYS_AHEAD = 21;

const SUNDAY = 0;
const [MONDAY, TUESDAY, FRIDAY, SATURDAY] = [1, 2, 5, 6];

const SERVICES = {
  cut: { name: "Corte masculino", durationMinutes: 30, priceCents: 45_00 },
  beard: { name: "Barba completa", durationMinutes: 30, priceCents: 35_00 },
  both: { name: "Corte + barba", durationMinutes: 60, priceCents: 70_00 },
  kids: { name: "Corte infantil", durationMinutes: 30, priceCents: 40_00 },
  brows: { name: "Sobrancelha", durationMinutes: 15, priceCents: 20_00 },
  bleach: { name: "Platinado", durationMinutes: 120, priceCents: 180_00 },
} as const;
type ServiceKey = keyof typeof SERVICES;

interface Worker {
  name: string;
  services: ServiceKey[];
  shift: [startMinute: number, endMinute: number];
  lunch: [startMinute: number, endMinute: number];
  dayOff: number;
}

const at = (hour: number, minute = 0): number => hour * 60 + minute;

const TEAM: Worker[] = [
  {
    ...{ name: "Rafael Costa", services: ["cut", "both", "beard", "kids"], dayOff: MONDAY },
    ...{ shift: [at(9), at(18)], lunch: [at(12), at(13)] },
  },
  {
    ...{ name: "Diego Martins", services: ["both", "cut", "bleach", "beard"], dayOff: TUESDAY },
    ...{ shift: [at(9, 30), at(19)], lunch: [at(12, 30), at(13, 30)] },
  },
  {
    ...{ name: "Bruno Almeida", services: ["brows", "kids", "cut", "bleach"], dayOff: SUNDAY },
    ...{ shift: [at(10), at(20)], lunch: [at(13), at(14)] },
  },
];

const OPENING = { startMinute: at(9), endMinute: at(20) };
const SUNDAY_CLOSING = at(14);

const CUSTOMERS = [
  ...["Ana Beatriz", "Carlos Henrique", "Fernanda", "Gustavo", "Helena", "Igor", "João Pedro"],
  ...["Larissa", "Marcelo", "Natália", "Otávio", "Paulo Sérgio", "Renata", "Samuel", "Tiago"],
  ...["Vanessa", "Wagner", "Yasmin", "André Luiz", "Bruna", "Caio", "Débora", "Eduardo"],
];

const HOLIDAYS = ["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"];

export interface BusinessIds {
  tenantId: string;
  channelId: string;
}

export function createBusiness(db: MemoryDb, today: string): BusinessIds {
  const { id: tenantId } = db.insert("tenant", {
    ...{ name: "Barbearia do Largo", phone: "+551190000000", timezone: TIMEZONE },
    ...{ address: "Rua do Largo, 120, Centro", status: "active" },
    paymentMethods: "Pix, cartão de débito ou crédito e dinheiro",
  }) as { id: string };
  const mine = { tenantId };

  db.insert("tenantSettings", {
    ...{ ...mine, slotStepMinutes: 15, dailyMessageLimit: 500 },
    ...{ cancelMinNoticeMinutes: 120, rescheduleMinNoticeMinutes: 120 },
    ...{ waitlistOfferMinutes: 30, quietFromMinute: at(22), quietUntilMinute: at(8) },
  });
  db.insert("aiSettings", {
    ...{ ...mine, enabled: true, assistantName: "Lara", tone: "descontraído e direto" },
    ...{ executeConfidence: 0.85, clarifyConfidence: 0.6 },
    automatedCategories: ["agendamento", "cancelamentos", "suporte"],
    ...{ greetingMessage: null, handoffMessage: null, fallbackMessage: null },
  });
  for (const weekday of [0, 1, 2, 3, 4, 5, 6]) {
    const endMinute = weekday === SUNDAY ? SUNDAY_CLOSING : OPENING.endMinute;
    db.insert("businessHour", { ...mine, weekday, ...OPENING, endMinute });
  }
  for (const date of holidaysFrom(today)) {
    db.insert("businessClosure", { ...mine, date: new Date(date) });
  }
  db.insert("reminderRule", { ...mine, minutesBefore: 24 * 60, asksForConfirmation: true });
  db.insert("reminderRule", { ...mine, minutesBefore: 2 * 60 });
  db.insert("readyAnswer", {
    ...{ ...mine, title: "Estacionamento" },
    keywords: ["estacionamento", "estacionar", "vaga de carro", "vaga para carro"],
    answer: "Temos convênio com o estacionamento ao lado: a primeira hora é por nossa conta.",
  });
  db.insert("readyAnswer", {
    ...{ ...mine, title: "Atraso" },
    keywords: ["atraso", "atrasar", "atrasado", "atrasada"],
    answer: "Esperamos até 10 minutos. Depois disso, a gente remarca para não atrasar os outros.",
  });
  const channel = { ...mine, provider: "fake", externalId: "demonstracao" };
  const { id: channelId } = db.insert("messagingChannel", channel) as { id: string };

  fillAgenda(db, tenantId, today);
  return { tenantId, channelId };
}

const holidaysFrom = (today: string): string[] => {
  const year = Number(today.slice(0, 4));
  return [year, year + 1]
    .flatMap((each) => HOLIDAYS.map((monthDay) => `${each}-${monthDay}`))
    .filter((date) => date >= today);
};

// ───────────────────────────────── Agenda ─────────────────────────────────

function fillAgenda(db: MemoryDb, tenantId: string, today: string): void {
  const services = Object.fromEntries(
    Object.entries(SERVICES).map(([key, service]) => [
      key,
      { ...service, id: db.insert("service", { tenantId, ...service }).id as string },
    ]),
  ) as Record<ServiceKey, (typeof SERVICES)[ServiceKey] & { id: string }>;
  const customers = CUSTOMERS.map((name) => db.insert("customer", { tenantId, name }).id as string);
  const holidays = new Set(holidaysFrom(today));

  for (const worker of TEAM) {
    const professionalId = db.insert("professional", { tenantId, name: worker.name }).id as string;
    const theirs = { tenantId, professionalId };
    for (const key of worker.services) {
      db.insert("professionalService", { ...theirs, serviceId: services[key].id });
    }
    for (const weekday of [0, 1, 2, 3, 4, 5, 6].filter((each) => each !== worker.dayOff)) {
      const [startMinute, endMinute] = shiftOn(worker, weekday);
      db.insert("professionalShift", { ...theirs, weekday, startMinute, endMinute });
      if (weekday === SUNDAY) continue;
      const [start, end] = worker.lunch;
      db.insert("professionalBreak", { ...theirs, weekday, startMinute: start, endMinute: end });
    }

    for (const date of datesBetween(today, addDaysToDate(today, DAYS_AHEAD))) {
      if (holidays.has(date) || weekdayOf(date) === worker.dayOff) continue;
      // A mesma data mostra a mesma agenda a quem recarregar a página.
      const random = seededBy(`${date} ${worker.name}`);
      const queue = shuffled(customers, seededBy(date));
      const mine = queue.filter((_, index) => index % TEAM.length === TEAM.indexOf(worker));
      for (const { key, startMinute } of planDay(worker, date, random)) {
        const { id: serviceId, durationMinutes, priceCents } = services[key];
        const customerId = mine.shift();
        if (!customerId) break;
        const startsAt = instantAt(date, startMinute, TIMEZONE);
        const endsAt = instantAt(date, startMinute + durationMinutes, TIMEZONE);
        db.insert("appointment", {
          ...{ ...theirs, serviceId, customerId, priceCents, startsAt, endsAt },
          ...{ blockedFrom: startsAt, blockedUntil: endsAt, status: "confirmed", source: "panel" },
        });
      }
    }
  }
}

function shiftOn({ shift: [start, end] }: Worker, weekday: number): [number, number] {
  return [start, weekday === SUNDAY ? Math.min(end, SUNDAY_CLOSING) : end];
}

/** Um dia de trabalho com alguns respiros. Sexta e sábado enchem mais. */
function planDay(worker: Worker, date: string, random: () => number) {
  const weekday = weekdayOf(date);
  const [start, end] = shiftOn(worker, weekday);
  const [lunchStart, lunchEnd] = weekday === SUNDAY ? [end, end] : worker.lunch;
  const pauseChance = weekday === FRIDAY || weekday === SATURDAY ? 0.3 : 0.5;
  const visits: { key: ServiceKey; startMinute: number }[] = [];
  let cursor = start;
  while (cursor < end) {
    if (random() < pauseChance) {
      cursor += random() < 0.5 ? 30 : 45;
      continue;
    }
    // O platinado leva duas horas: um ou outro por semana.
    const usual = worker.services.filter((key) => key !== "bleach" || random() < 0.2);
    const key = usual[Math.floor(random() * usual.length)] ?? "cut";
    const until = cursor + SERVICES[key].durationMinutes;
    if (cursor < lunchEnd && until > lunchStart) {
      cursor = lunchEnd;
      continue;
    }
    if (until > end) break;
    visits.push({ key, startMinute: cursor });
    cursor = until;
  }
  return visits;
}

/** Números de 0 a 1, sempre os mesmos para o mesmo texto (FNV-1a e mulberry32). */
function seededBy(text: string): () => number {
  let state = 2_166_136_261;
  for (const letter of text) state = Math.imul(state ^ (letter.codePointAt(0) ?? 0), 16_777_619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const shuffled = <T>(items: readonly T[], random: () => number): T[] =>
  items
    .map((item) => ({ item, order: random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item);
