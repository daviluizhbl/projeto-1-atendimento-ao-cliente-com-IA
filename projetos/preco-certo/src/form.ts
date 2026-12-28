import { numberFrom } from "../../comum/numero.ts";
import type { Plan } from "./model.ts";
import { DOLLAR, FIXED, MODELS, READING, RECEIVING } from "./research.ts";

// Do que a pessoa digitou para os números da conta.

interface Rule {
  /** Completa "Digite". */
  name: string;
  least: number;
  most: number;
  isWhole?: boolean;
}

const RULES = {
  price: { name: "o preço por mês", least: 1, most: 5_000 },
  team: { name: "quantos profissionais o assinante tem", least: 1, most: 200, isWhole: true },
  bookings: { name: "os horários marcados por mês", least: 1, most: 20_000, isWhole: true },
  clients: { name: "quantos assinantes você tem", least: 1, most: 5_000, isWhole: true },
  goal: { name: "quanto quer tirar por mês", least: 0, most: 100_000 },
  byRobot: { name: "a parte marcada pelo robô", least: 0, most: 100 },
  messages: { name: "as mensagens do robô até marcar", least: 1, most: 50 },
  questions: { name: "as conversas que só perguntam", least: 0, most: 1_000 },
  reminders: { name: "os lembretes por horário", least: 0, most: 10, isWhole: true },
  dollar: { name: "o preço do dólar", least: 1, most: 100 },
  tokensIn: { name: "os tokens lidos por mensagem", least: 0, most: 1_000_000, isWhole: true },
  tokensOut: { name: "os tokens escritos por mensagem", least: 0, most: 100_000, isWhole: true },
  server: { name: "o servidor", least: 0, most: 100_000 },
  accountant: { name: "o contador", least: 0, most: 100_000 },
  others: { name: "as outras contas fixas", least: 0, most: 1_000_000 },
} satisfies Record<string, Rule>;

export type Field = keyof typeof RULES;
export const FIELDS = Object.keys(RULES) as Field[];
export type Fields = Record<Field, string>;

/** Três tamanhos de assinante, com uns seis horários por profissional em cada dia de trabalho. */
export const SIZES = [
  { name: "1 pessoa", team: "1", bookings: "150" },
  { name: "3 pessoas", team: "3", bookings: "450" },
  { name: "8 pessoas", team: "8", bookings: "1.200" },
];

export interface Choices {
  model: string;
  receiving: string;
  /** Quem paga as mensagens à Meta. */
  payer: "me" | "client";
}

const typed = (value: number): string => value.toLocaleString("pt-BR");

/** Como a página abre. Horários, equipe e meta são exemplo; o resto tem fonte. */
export const START: Fields = {
  ...{ price: "89", team: "3", bookings: "450", clients: "20", goal: "3.000" },
  ...{ byRobot: "80", messages: "5", questions: "30", reminders: "2" },
  ...{ dollar: typed(DOLLAR), tokensIn: typed(READING.input), tokensOut: typed(READING.output) },
  ...{ server: typed(FIXED.server), accountant: typed(FIXED.accountant) },
  others: typed(FIXED.others),
};
export const START_CHOICES: Choices = { model: "haiku-5-5", receiving: "pix", payer: "me" };

export interface Problem {
  field: Field;
  message: string;
}

/** A primeira coisa que impede a conta, dita de um jeito que se resolve. */
export function problemOf(fields: Fields): Problem | null {
  for (const field of FIELDS) {
    const { name, least, most, isWhole }: Rule = RULES[field];
    const value = numberFrom(fields[field]);
    const says = (message: string) => ({ field, message });
    if (value === null) return says(`Digite ${name}, só com números.`);
    if (isWhole && !Number.isInteger(value)) return says(`Digite ${name} em um número inteiro.`);
    if (value < least || value > most) {
      return says(`Digite ${name} entre ${typed(least)} e ${typed(most)}.`);
    }
  }
  return null;
}

export interface Asked {
  plan: Plan;
  team: number;
  clients: number;
  goal: number;
}

/** Os números da conta. Só vale depois de `problemOf` não achar nada. */
export function readForm(fields: Fields, choices: Choices): Asked {
  const read = (field: Field) => numberFrom(fields[field]) ?? 0;
  const [firstModel] = MODELS;
  const [firstReceiving] = RECEIVING;
  const model = MODELS.find(({ id }) => id === choices.model) ?? firstModel;
  const receiving = RECEIVING.find(({ id }) => id === choices.receiving) ?? firstReceiving;
  if (!model || !receiving) throw new Error("Falta um modelo ou uma forma de receber.");
  return {
    ...{ team: read("team"), clients: read("clients"), goal: read("goal") },
    plan: {
      ...{ price: read("price"), bookings: read("bookings"), byRobot: read("byRobot") / 100 },
      ...{ messages: read("messages"), questions: read("questions"), reminders: read("reminders") },
      ...{ model, receiving, dollar: read("dollar") },
      reading: { input: read("tokensIn"), output: read("tokensOut") },
      isMetaPaidByClient: choices.payer === "client",
      fixed: read("server") + read("accountant") + read("others"),
    },
  };
}
