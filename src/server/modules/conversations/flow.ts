import { addHours } from "date-fns";
import { formatDayAndTime, formatPrice, formatShortDay, formatTime } from "@/lib/format";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import type { PublicCatalog } from "@/server/modules/catalog/public-catalog";
import {
  listUpcomingAppointments,
  requireChangeable,
  type AppointmentSummary,
} from "@/server/modules/scheduling/appointments";
import { AppointmentNotActiveError } from "@/server/modules/scheduling/errors";
import type { Opening } from "@/server/modules/scheduling/openings";
import {
  checkSlot,
  searchOpenings,
  type SlotWish,
} from "@/server/modules/scheduling/search-openings";
import { AppError } from "@/server/platform/errors";
import { MAX_OPTIONS, type Option, type Plan, type Question } from "./state";

// O caminho de marcar, remarcar e cancelar, uma pergunta por vez. Daqui nada muda na agenda:
// o fim de cada caminho é o resumo que o cliente precisa confirmar (ver answers.ts).

/** Sem resposta por este tempo, a conversa recomeça. */
export const ANSWER_HOURS = 2;
/** Até onde procurar horário sem o cliente dizer o dia. */
const DAYS_AHEAD = 14;
/** Mais longe que qualquer antecedência que um serviço aceita. */
const MAX_DAYS_AHEAD = 366;
const SHOWN_DAYS = 7;
const SHOWN_TIMES = 8;
const YES_OR_NO = "Responda SIM ou NÃO.";

/** Com quem se fala, o que o negócio oferece e que horas são. */
export interface Desk {
  tenantId: string;
  customer: { type: "customer"; id: string };
  catalog: PublicCatalog;
  now: Date;
}

/** O que dizer e o que esperar da próxima mensagem. */
export interface Reply {
  text: string;
  next: { plan?: Plan; options?: Option[]; question?: Question };
}

type Choice = [label: string, option: Option];

export const HUMAN: Choice = ["Falar com atendente", { goal: "human" }];

/** Uma lista numerada. `plan` é o que continua valendo se a resposta não for um número. */
export function ask(
  text: string,
  choices: Choice[],
  plan?: Plan,
  hint = choices.length > MAX_OPTIONS ? "Há mais opções: escreva o nome da que você quer." : "",
): Reply {
  const shown = choices.slice(0, MAX_OPTIONS);
  const lines = shown.map(([label], index) => `${index + 1}. ${label}`);
  return {
    text: [text, lines.join("\n"), hint].filter(Boolean).join("\n\n"),
    next: { plan, options: shown.map(([, option]) => option) },
  };
}

export const menu = (intro: string): Reply =>
  ask(intro, [
    ["Agendar", { goal: "book" }],
    ["Remarcar", { goal: "reschedule" }],
    ["Cancelar", { goal: "cancel" }],
    HUMAN,
  ]);

/** Uma recusa prevista, que se explica ao cliente. O resto é problema nosso, e tenta de novo. */
export const isRefusal = (error: unknown): error is AppError =>
  error instanceof AppError && error.httpStatus < 500;

/** A próxima pergunta para completar o plano ou, com tudo escolhido, o resumo a confirmar. */
export async function advance(desk: Desk, plan: Plan): Promise<Reply> {
  try {
    return await (plan.goal === "book" ? planBooking(desk, plan) : planChange(desk, plan));
  } catch (error) {
    if (isRefusal(error)) return menu(error.publicMessage);
    throw error;
  }
}

const only = <Item>(items: readonly Item[]): Item | undefined =>
  items.length === 1 ? items[0] : undefined;

export const describePrice = ({
  name,
  priceCents,
  durationMinutes,
}: PublicCatalog["services"][number]): string =>
  `${name}: ${formatPrice(priceCents)}, ${durationMinutes} min`;

export const describe = (
  {
    service,
    professional,
    startsAt,
  }: Pick<AppointmentSummary, "service" | "professional" | "startsAt">,
  timezone: string,
): string => `${service.name} com ${professional.name}, ${formatDayAndTime(startsAt, timezone)}`;

async function planBooking(desk: Desk, plan: Plan): Promise<Reply> {
  const { catalog, now } = desk;
  const { services, business } = catalog;
  if (services.length === 0) return ask("No momento não há nada para marcar por aqui.", [HUMAN]);
  const service = services.find(({ id }) => id === plan.serviceId) ?? only(services);
  if (!service) {
    const choices = services.map((item): Choice => [
      describePrice(item),
      { ...plan, serviceId: item.id },
    ]);
    return ask("Qual serviço você quer?", choices, { ...plan, serviceId: undefined });
  }

  const { id: serviceId, professionals, priceCents } = service;
  const isKnown = professionals.some(({ id }) => id === plan.professionalId);
  const professionalId =
    plan.professionalId === null || isKnown ? plan.professionalId : only(professionals)?.id;
  const chosen = { ...plan, serviceId, professionalId };
  if (professionalId === undefined) {
    const choices = professionals.map(({ id, name }): Choice => [
      name,
      { ...chosen, professionalId: id },
    ]);
    const anyone: Choice = ["Tanto faz", { ...chosen, professionalId: null }];
    return ask("Com quem você prefere?", [anyone, ...choices], chosen);
  }

  return chooseTime(desk, chosen, { serviceId, professionalId }, (professional, startsAt) => {
    const summary = describe({ service, professional, startsAt }, business.timezone);
    return {
      text: `${summary}, ${formatPrice(priceCents)}.\nPosso marcar? ${YES_OR_NO}`,
      question: {
        kind: "book",
        serviceId,
        professionalId: professional.id,
        startsAt,
        priceCents,
        expiresAt: addHours(now, ANSWER_HOURS),
      },
    };
  });
}

/** Remarcar e cancelar começam iguais: por saber de qual horário se fala. */
async function planChange(desk: Desk, plan: Plan): Promise<Reply> {
  const { tenantId, customer, catalog, now } = desk;
  const { timezone, cancelMinNoticeMinutes, rescheduleMinNoticeMinutes } = catalog.business;
  const isCancellation = plan.goal === "cancel";
  const upcoming = await listUpcomingAppointments(tenantId, customer.id, now);
  if (upcoming.length === 0) return menu("Você não tem horário marcado por aqui.");

  const { appointmentId } = plan;
  const appointment = appointmentId
    ? upcoming.find(({ id }) => id === appointmentId)
    : only(upcoming);
  if (!appointment) {
    if (appointmentId) throw new AppointmentNotActiveError();
    const choices = upcoming.map((item): Choice => [
      describe(item, timezone),
      { ...plan, appointmentId: item.id },
    ]);
    return ask(`Qual você quer ${isCancellation ? "cancelar" : "remarcar"}?`, choices, plan);
  }

  // Quem já não pode mudar fica sabendo agora, e não depois de escolher tudo.
  const minNotice = isCancellation ? cancelMinNoticeMinutes : rescheduleMinNoticeMinutes;
  requireChangeable(appointment, customer, minNotice, now);

  const { id, service, professional, startsAt } = appointment;
  const chosen = { ...plan, appointmentId: id };
  const expiresAt = addHours(now, ANSWER_HOURS);
  if (isCancellation) {
    return {
      text: `Cancelar ${describe(appointment, timezone)}? ${YES_OR_NO}`,
      next: { plan: chosen, question: { kind: "cancel", appointmentId: id, expiresAt } },
    };
  }

  const wish = {
    serviceId: service.id,
    professionalId: plan.professionalId === undefined ? professional.id : plan.professionalId,
    alreadyBooked: true,
    moving: { id, startsAt, professionalId: professional.id },
  };
  return chooseTime(desk, chosen, wish, (host, newStart) => ({
    text: [
      `Mudar ${describe(appointment, timezone)}`,
      `para ${formatDayAndTime(newStart, timezone)}, com ${host.name}?\n${YES_OR_NO}`,
    ].join("\n"),
    question: {
      kind: "reschedule",
      appointmentId: id,
      professionalId: host.id,
      startsAt: newStart,
      expiresAt,
    },
  }));
}

type Summarize = (
  host: { id: string; name: string },
  startsAt: Date,
) => { text: string; question: Question };

/** Do dia para a hora. Escolhido um horário livre, mostra o resumo. */
async function chooseTime(
  desk: Desk,
  plan: Plan,
  wish: Omit<SlotWish, "startsAt" | "bookedBy">,
  summarize: Summarize,
): Promise<Reply> {
  const { tenantId, now } = desk;
  const { timezone } = desk.catalog.business;
  const choice = { ...wish, bookedBy: "customer" as const };
  const today = localDate(now, timezone);
  const { date, time } = plan;
  // Data que ninguém poderia marcar nem chega ao banco: ela pode ter vindo de qualquer lugar.
  const isReachable =
    date !== undefined && today <= date && date <= addDaysToDate(today, MAX_DAYS_AHEAD);
  const at = ({ startsAt }: Opening): Plan => ({
    ...plan,
    date: localDate(startsAt, timezone),
    time: formatTime(startsAt, timezone),
  });

  if (isReachable && time) {
    const [hour = 0, minute = 0] = time.split(":").map(Number);
    const startsAt = instantAt(date, hour * 60 + minute, timezone);
    const slot = await checkSlot(tenantId, { ...choice, startsAt }, now);
    if ("host" in slot) {
      const { text, question } = summarize(slot.host, startsAt);
      return { text, next: { plan, question } };
    }
    if (slot.alternatives.length > 0) {
      return ask(
        `Não há horário livre em ${formatDayAndTime(startsAt, timezone)}. Os mais próximos são:`,
        slot.alternatives.map((opening) => [
          formatDayAndTime(opening.startsAt, timezone),
          at(opening),
        ]),
        { ...plan, time: undefined },
        "Ou escreva outro dia e horário.",
      );
    }
  } else if (isReachable) {
    const openings = await searchOpenings(tenantId, { ...choice, from: date, to: date }, now);
    if (openings.length > 0) {
      return ask(
        `Horários livres em ${dayOf(date, timezone)}:`,
        spread(openings, SHOWN_TIMES).map((opening) => [
          formatTime(opening.startsAt, timezone),
          at(opening),
        ]),
        plan,
        "Ou escreva outro horário, como 15:30.",
      );
    }
  }

  const span = { from: today, to: addDaysToDate(today, DAYS_AHEAD) };
  const openings = await searchOpenings(tenantId, { ...choice, ...span }, now);
  const days = [...new Set(openings.map(({ startsAt }) => localDate(startsAt, timezone)))];
  const intro = date ? `Não há horário livre em ${dayOf(date, timezone)}. ` : "";
  const undecided = { ...plan, date: undefined };
  if (days.length === 0) {
    return {
      text: `${intro}Não encontrei horário nos próximos ${DAYS_AHEAD} dias. Escreva outro dia, como ${exampleDay(today)}, ou responda ATENDENTE para falar com a equipe.`,
      next: { plan: undecided },
    };
  }
  return ask(
    `${intro}Para que dia?`,
    days.slice(0, SHOWN_DAYS).map((day) => [dayOf(day, timezone), { ...plan, date: day }]),
    undecided,
    `Ou escreva outro dia, como ${exampleDay(today)}.`,
  );
}

const NOON = 12 * 60;
const dayOf = (date: string, timezone: string): string =>
  formatShortDay(instantAt(date, NOON, timezone), timezone);

/** Um dia que ainda não passou nem está na lista. */
function exampleDay(today: string): string {
  const [, month, day] = addDaysToDate(today, DAYS_AHEAD + 7).split("-");
  return `${day}/${month}`;
}

/** Alguns horários do dia inteiro, e não só os primeiros. */
function spread<Item>(items: Item[], max: number): Item[] {
  if (items.length <= max) return items;
  const step = (items.length - 1) / (max - 1);
  const picked = new Set(Array.from({ length: max }, (_, index) => Math.round(index * step)));
  return items.filter((_, index) => picked.has(index));
}
