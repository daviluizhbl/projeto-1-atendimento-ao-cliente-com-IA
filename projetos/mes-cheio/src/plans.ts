// Os quatro negócios do mês. Cada um existe por um motivo: o que há de incomum nele é o que pode
// quebrar a conta de horários.

import { between, type Random } from "../../comum/sorteio.ts";
import type { Professional, Service, Shop, Weekly } from "./shop.ts";

const at = (hour: number, minute = 0): number => hour * 60 + minute;
const [SUN, MON, TUE, WED, THU, FRI, SAT] = [0, 1, 2, 3, 4, 5, 6] as const;

const on = (weekdays: readonly number[], from: number, to: number): Weekly[] =>
  weekdays.map((weekday) => ({ weekday, from, to }));

/** Um ID com o formato de UUID que depende só da semente. */
export function idFrom(random: Random): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = "a";
  const text = hex.join("");
  return [
    text.slice(0, 8),
    text.slice(8, 12),
    text.slice(12, 16),
    text.slice(16, 20),
    text.slice(20),
  ].join("-");
}

type ServicePlan = Omit<Service, "id" | "before" | "after" | "notice" | "reach"> &
  Partial<Pick<Service, "before" | "after" | "notice" | "reach">>;

interface TeamPlan {
  name: string;
  shifts: Weekly[];
  breaks: Weekly[];
  /** Os nomes dos serviços. Ausente: todos. */
  does?: string[];
}

interface Plan extends Pick<
  Shop,
  | "slug"
  | "name"
  | "assistant"
  | "address"
  | "payment"
  | "hours"
  | "holidays"
  | "answers"
  | "demand"
> {
  services: ServicePlan[];
  team: TeamPlan[];
}

const WEEK = [MON, TUE, WED, THU, FRI, SAT];

/** O caso comum: três cadeiras, almoço de cada um em uma hora, uma folga por pessoa. */
const BARBERSHOP: Plan = {
  slug: "navalha",
  name: "Barbearia Navalha",
  assistant: "Nico",
  address: "Rua das Acácias, 120",
  payment: "Pix, dinheiro e cartão",
  hours: [
    ...on([MON, TUE, WED, THU, FRI], at(9), at(20)),
    ...on([SAT], at(8), at(18)),
    ...on([SUN], at(9), at(14)),
  ],
  holidays: [["2027-03-26", "Sexta-feira Santa"]],
  answers: [
    {
      title: "Estacionamento",
      keywords: ["estacionamento", "estacionar"],
      answer: "Temos convênio com o estacionamento ao lado: uma hora grátis.",
    },
  ],
  demand: 0.9,
  services: [
    { name: "Corte masculino", minutes: 30, cents: 45_00 },
    { name: "Barba completa", minutes: 30, cents: 35_00 },
    { name: "Corte + barba", minutes: 60, cents: 70_00 },
    { name: "Corte infantil", minutes: 30, cents: 40_00 },
    { name: "Sobrancelha", minutes: 15, cents: 20_00 },
    { name: "Platinado", minutes: 120, cents: 180_00, after: 10 },
  ],
  team: [
    {
      name: "Rafael Costa",
      shifts: on([MON, TUE, WED, THU, FRI, SAT], at(9), at(18)),
      breaks: on(WEEK, at(12), at(13)),
    },
    {
      name: "Bruno Dias",
      shifts: on([TUE, WED, THU, FRI, SAT, SUN], at(11), at(20)),
      breaks: on(WEEK, at(15), at(15, 45)),
    },
    {
      name: "Caio Mendes",
      shifts: on([MON, WED, THU, FRI, SAT], at(9), at(20)),
      breaks: [...on(WEEK, at(12, 30), at(13, 30)), ...on(WEEK, at(17), at(17, 15))],
      does: ["Corte masculino", "Barba completa", "Corte + barba", "Corte infantil", "Sobrancelha"],
    },
  ],
};

/** Antecedência de um dia, intervalo entre sessões e almoço que volta às 13:10. */
const CLINIC: Plan = {
  slug: "passo-firme",
  name: "Clínica Passo Firme",
  assistant: "Lia",
  address: "Avenida Central, 900, sala 12",
  payment: "Pix e cartão, em até 3 vezes",
  hours: [...on([MON, TUE, WED, THU, FRI], at(7), at(19)), ...on([SAT], at(8), at(12))],
  holidays: [
    ["2027-03-26", "Sexta-feira Santa"],
    ["2027-03-27", "Recesso"],
  ],
  answers: [
    {
      title: "Convênio",
      keywords: ["convenio", "plano de saude"],
      answer: "Atendemos só particular, e damos recibo para reembolso.",
    },
  ],
  demand: 1.05,
  services: [
    { name: "Avaliação", minutes: 60, cents: 180_00, after: 10, notice: 24 * 60 },
    { name: "Sessão de fisioterapia", minutes: 50, cents: 120_00, after: 10 },
    { name: "Pilates em dupla", minutes: 50, cents: 90_00, after: 10, reach: 21 },
    { name: "Acupuntura", minutes: 40, cents: 150_00, before: 5, after: 10, notice: 180 },
  ],
  team: [
    {
      name: "Helena Prado",
      shifts: on([MON, TUE, WED, THU, FRI], at(7), at(16)),
      breaks: on(WEEK, at(12), at(13, 10)),
      does: ["Avaliação", "Sessão de fisioterapia"],
    },
    {
      name: "Otávio Nunes",
      shifts: [...on([MON, WED, FRI], at(10), at(19)), ...on([SAT], at(8), at(12))],
      breaks: on(WEEK, at(13), at(14)),
      does: ["Sessão de fisioterapia", "Pilates em dupla"],
    },
    {
      name: "Lívia Rocha",
      shifts: on([TUE, THU], at(8), at(19)),
      breaks: on(WEEK, at(12), at(13)),
      does: ["Acupuntura", "Avaliação"],
    },
  ],
};

/** Fecha para o almoço, folga na segunda, quem faz unha não faz cabelo, serviço de quatro horas. */
const SALON: Plan = {
  slug: "dona-cida",
  name: "Salão Dona Cida",
  assistant: "Assistente",
  address: "Praça da Matriz, 45",
  payment: "Pix e dinheiro",
  hours: [
    ...on([TUE, WED, THU, FRI, SAT], at(9), at(12)),
    ...on([TUE, WED, THU, FRI, SAT], at(13), at(19)),
  ],
  holidays: [["2027-03-26", "Sexta-feira Santa"]],
  answers: [],
  demand: 0.8,
  services: [
    { name: "Escova", minutes: 45, cents: 60_00 },
    { name: "Corte feminino", minutes: 60, cents: 110_00 },
    { name: "Coloração", minutes: 150, cents: 260_00, after: 15 },
    { name: "Progressiva", minutes: 240, cents: 390_00, before: 10, after: 15, notice: 12 * 60 },
    { name: "Manicure", minutes: 45, cents: 40_00 },
    { name: "Pedicure", minutes: 45, cents: 45_00 },
    { name: "Manicure e pedicure", minutes: 90, cents: 80_00 },
  ],
  team: [
    {
      name: "Cida Ramos",
      shifts: on([TUE, WED, THU, FRI, SAT], at(9), at(19)),
      breaks: [],
      does: ["Escova", "Corte feminino", "Coloração", "Progressiva"],
    },
    {
      name: "Marta Lopes",
      shifts: on([WED, THU, FRI, SAT], at(10), at(19)),
      breaks: on(WEEK, at(15), at(15, 20)),
      does: ["Escova", "Corte feminino", "Coloração", "Progressiva"],
    },
    {
      name: "Jéssica Alves",
      shifts: on([TUE, WED, THU, FRI, SAT], at(9), at(17)),
      breaks: [],
      does: ["Manicure", "Pedicure", "Manicure e pedicure"],
    },
    {
      name: "Rute Silva",
      shifts: on([TUE, THU, FRI, SAT], at(11), at(19)),
      breaks: on(WEEK, at(16), at(16, 30)),
      does: ["Manicure", "Pedicure", "Manicure e pedicure", "Escova"],
    },
  ],
};

/** Vira a meia-noite: um atendimento começa na sexta e acaba no sábado. */
const NIGHT: Plan = {
  slug: "meia-noite",
  name: "Estúdio Meia-Noite",
  assistant: "Dante",
  address: "Rua do Porto, 7",
  payment: "Pix",
  hours: [...on([WED, THU, FRI, SAT], at(18), at(24)), ...on([THU, FRI, SAT, SUN], at(0), at(3))],
  holidays: [],
  answers: [
    {
      title: "Idade",
      keywords: ["idade", "menor de idade"],
      answer: "Só atendemos maiores de 18 anos, com documento.",
    },
  ],
  demand: 0.7,
  services: [
    { name: "Tatuagem pequena", minutes: 60, cents: 250_00, after: 15 },
    { name: "Tatuagem média", minutes: 150, cents: 600_00, after: 20 },
    { name: "Piercing", minutes: 20, cents: 90_00, after: 10, notice: 30 },
  ],
  team: [
    {
      name: "Dante Reis",
      shifts: [
        ...on([WED, THU, FRI, SAT], at(18), at(24)),
        ...on([THU, FRI, SAT, SUN], at(0), at(3)),
      ],
      breaks: on([WED, THU, FRI, SAT], at(22), at(22, 30)),
    },
    {
      name: "Iara Campos",
      shifts: [...on([FRI, SAT], at(20), at(24)), ...on([SAT, SUN], at(0), at(2))],
      breaks: [],
      does: ["Piercing", "Tatuagem pequena"],
    },
  ],
};

export const PLANS = { barbearia: BARBERSHOP, clinica: CLINIC, salao: SALON, estudio: NIGHT };
export type PlanName = keyof typeof PLANS;

/** O negócio do plano, com IDs que saem da semente. */
export function shopFrom(plan: Plan, random: Random): Shop {
  const services = plan.services.map((service): Service => ({
    before: 0,
    after: 0,
    notice: 60,
    reach: 60,
    ...service,
    id: idFrom(random),
  }));
  const team = plan.team.map(({ name, shifts, breaks, does }): Professional => ({
    id: idFrom(random),
    name,
    shifts,
    breaks,
    does: new Set(
      services.filter((service) => !does || does.includes(service.name)).map(({ id }) => id),
    ),
  }));
  return {
    ...plan,
    id: idFrom(random),
    number: `numero-${plan.slug}-${between(random, 1, 1e9)}`,
    channelId: idFrom(random),
    services,
    team,
    members: [
      { id: idFrom(random), role: "owner" },
      { id: idFrom(random), role: "owner" },
    ],
  };
}
