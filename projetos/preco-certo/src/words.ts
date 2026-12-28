import { count, exact, money, percent, whole } from "../../comum/numero.ts";
import type { Asked, Choices } from "./form.ts";
import type { Weighed } from "./levers.ts";
import {
  bookingsUntilLoss,
  clientsFor,
  monthWith,
  ownerInss,
  perClient,
  priceFor,
  taxRate,
  usageOf,
  type Rival,
  type Split,
} from "./model.ts";
import { META, MODELS, READ_ON, RECEIVING } from "./research.ts";

// As frases que mudam com os números. "Assinante" é o negócio que paga a mensalidade; "cliente",
// quem marca horário nele.

const subscribers = (n: number): string => count(n, "assinante", "assinantes");
const bookingsOf = (n: number): string => count(n, "horário marcado", "horários marcados");
const people = (n: number): string => count(n, "profissional", "profissionais");

const listOf = (items: string[]): string =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;

// ─── O cartaz ───────────────────────────────────────────────────────────────

/** Menos que isto por assinante, para mais ou para menos, é empate. */
const EVEN = 0.5;

export const remains = (value: number): string =>
  `${value < 2 ? "sobra" : "sobram"} ${money(value)}`;

export function headline(left: number): string {
  if (Math.abs(left) < EVEN) return "Por este preço, a conta empata";
  if (left < 0) return `Por este preço, cada assinante dá ${money(-left)} de prejuízo`;
  return `Por este preço, ${remains(left)} de cada assinante`;
}

export function deck({ plan, team, clients }: Asked): string {
  const each = `${people(team)} e ${bookingsOf(plan.bookings)} por mês`;
  const who =
    clients === 1
      ? `É um assinante, com ${each}.`
      : `São ${subscribers(clients)}, cada um com ${each}.`;
  const even = clientsFor(plan, 0);
  if (even === null) return `${who} Por este preço, nenhum número de assinantes paga as contas.`;
  if (even === clients) return `${who} É o mínimo para pagar as contas.`;
  if (even === 1) return `${who} As contas se pagam já com o primeiro.`;
  return `${who} As contas se pagam a partir de ${whole(even)}.`;
}

export interface Tag {
  price: number;
  words: string;
}

/** Os preços que respondem às duas perguntas do dono: pagar as contas e viver disso. */
export function tagsFor({ plan, clients, goal }: Asked): Tag[] {
  const tags: Tag[] = [];
  const even = priceFor(plan, clients, 0);
  if (even !== null) tags.push({ price: Math.max(1, even), words: "paga as contas" });
  const living = goal > 0 ? priceFor(plan, clients, goal / clients) : null;
  if (living !== null) tags.push({ price: living, words: `deixa ${exact(goal)} por mês` });
  return tags;
}

// ─── Para onde vai o dinheiro ───────────────────────────────────────────────

export type Part = Exclude<keyof Split, "revenue" | "left">;
/** Na ordem em que aparecem, que não muda com os números. */
export const PARTS: Part[] = ["meta", "taxes", "fixed", "receiving", "ai"];

export const PART_NAMES: Record<Part, string> = {
  meta: "Mensagens à Meta",
  taxes: "Imposto e INSS",
  fixed: "Contas fixas",
  receiving: "Cobrança",
  ai: "IA",
};

function messagesOf({ plan }: Asked): string {
  const { replies } = usageOf(plan);
  const warned = plan.bookings * (1 - plan.byRobot);
  const paid = Math.max(0, replies - META.freeReplies);
  const parts = [
    [plan.bookings * plan.reminders, "lembrete", "lembretes"],
    [warned, "aviso ou código", "avisos ou códigos"],
    [paid, "resposta além das mil grátis", "respostas além das mil grátis"],
  ] as const;
  return listOf(
    parts
      .filter(([amount]) => Math.round(amount) > 0)
      .map(([amount, one, many]) => count(Math.round(amount), one, many)),
  );
}

/** O que está dentro de cada parte da conta. */
export function detailsOf(asked: Asked, choices: Choices): Record<Part, string> {
  const { plan, clients } = asked;
  const revenue = plan.price * clients;
  const messages = messagesOf(asked);
  const readings = Math.round(usageOf(plan).readings);
  const model = MODELS.find(({ id }) => id === choices.model) ?? MODELS[0];
  return {
    meta: plan.isMetaPaidByClient
      ? "O assinante paga direto à Meta"
      : messages || "Nenhuma mensagem paga",
    taxes: `Simples, ${percent(taxRate(revenue))} do que entra, e o INSS da sua retirada`,
    fixed:
      clients === 1
        ? "Servidor, contador e domínio, por conta de um assinante só"
        : `${exact(plan.fixed)} de servidor, contador e domínio, divididos por ${whole(clients)}`,
    receiving: (RECEIVING.find(({ id }) => id === choices.receiving) ?? RECEIVING[0])?.name ?? "",
    ai: `${count(readings, "mensagem lida", "mensagens lidas")} pelo ${model?.name ?? ""}`,
  };
}

// ─── O que dá para mudar ────────────────────────────────────────────────────

export function deltaOf(delta: number): string {
  const size = Math.abs(delta);
  if (size < 0.005) return "não muda";
  // De mil em diante os centavos não cabem ao lado da barra, nem fazem falta.
  return `${delta > 0 ? "+" : "−"} ${size < 1_000 ? exact(size) : money(size)}`;
}

export const leversTitle = ([first]: Weighed[]): string =>
  first && Math.abs(first.delta) >= EVEN
    ? `O que mais muda a conta é ${first.subject}`
    : "Aqui, nenhuma mudança sozinha pesa muito";

// ─── O tamanho do assinante ─────────────────────────────────────────────────

/** Mais horários por mês do que isto, só um negócio com mais de trinta profissionais. */
const HUGE = 5_000;

export function sizesTitle({ plan, clients }: Asked): string {
  const most = bookingsUntilLoss(plan, clients);
  const price = `A ${exact(plan.price)}`;
  if (most === null || most > HUGE) return `${price}, assinante de qualquer tamanho dá lucro`;
  if (most === 0) return `${price}, nem o menor assinante dá lucro`;
  return `${price}, o assinante dá lucro até ${count(most, "horário", "horários")} por mês`;
}

export const sizesText = ({ plan }: Asked): string =>
  plan.isMetaPaidByClient
    ? "Com as mensagens por conta do assinante, quem marca mais quase não custa mais: aqui, só a IA cresce com o movimento."
    : "Cada horário marcado gasta mensagens, e a mensalidade não cresce com eles. Um preço só cobra demais do pequeno ou de menos do grande.";

// ─── Quantos assinantes ─────────────────────────────────────────────────────

export function clientsTitle({ plan }: Asked): string {
  const even = clientsFor(plan, 0);
  if (even === null) return `A ${exact(plan.price)}, nenhum número de assinantes paga as contas`;
  if (even === 1) return "As contas se pagam já com o primeiro assinante";
  return `As contas se pagam a partir de ${subscribers(even)}`;
}

export function clientsText({ plan, goal }: Asked): string {
  const always = `As contas fixas (${exact(plan.fixed)}) e o INSS da sua retirada (a partir de ${money(ownerInss(1))}) vêm todo mês, com um assinante ou com cem.`;
  if (goal <= 0) return always;
  const needed = clientsFor(plan, goal);
  if (needed === null) {
    return `${always} Sobrar ${exact(goal)} por mês não cabe neste preço, nem no limite do Simples.`;
  }
  return `${always} Para sobrar ${exact(goal)} por mês, ${needed === 1 ? "basta um" : `são precisos ${whole(needed)}`}.`;
}

// ─── A IA ───────────────────────────────────────────────────────────────────

export function aiTitle(cost: number): string {
  if (cost <= 0) return "Sem mensagens para ler, a IA não custa nada";
  if (cost < 0.01) return "A IA custa menos de 1 centavo por mês de cada assinante";
  return `A IA custa ${exact(cost)} por mês de cada assinante`;
}

// ─── Quem já vende ──────────────────────────────────────────────────────────

export function marketTitle(team: number, rivals: Rival[]): string {
  const prices = rivals.filter(({ answers }) => answers === "ai").map(({ total }) => total);
  const who = team === 1 ? "um profissional" : `${whole(team)} profissionais`;
  if (prices.length === 0) return `Para ${who}, não achei plano com IA`;
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return low === high
    ? `Para ${who}, o plano com IA custa ${exact(low)}`
    : `Para ${who}, quem tem IA no WhatsApp cobra de ${exact(low)} a ${exact(high)}`;
}

export function marketText(price: number, rivals: Rival[]): string {
  const prices = rivals.filter(({ answers }) => answers === "ai").map(({ total }) => total);
  const below = prices.filter((total) => total < price).length;
  if (prices.length === 0) return "";
  if (below === 0)
    return `Nenhum dos ${whole(prices.length)} planos com IA custa menos que ${exact(price)}.`;
  if (below === prices.length)
    return `Os ${whole(below)} planos com IA custam menos que ${exact(price)}.`;
  return `Dos ${whole(prices.length)} planos com IA, ${whole(below)} ${below === 1 ? "custa" : "custam"} menos que ${exact(price)}.`;
}

// ─── Para levar embora ──────────────────────────────────────────────────────

export function summary(asked: Asked, choices: Choices): string {
  const { plan, team, clients, goal } = asked;
  const part = perClient(plan, clients);
  const month = monthWith(plan, clients).left;
  const even = clientsFor(plan, 0);
  const needed = goal > 0 ? clientsFor(plan, goal) : null;
  const details = detailsOf(asked, choices);
  const tags = tagsFor(asked);
  return [
    `${exact(plan.price)} por mês, com ${subscribers(clients)} de ${people(team)} e ${bookingsOf(plan.bookings)}.`,
    "",
    "De cada assinante, por mês:",
    ...PARTS.map((name) => `- ${PART_NAMES[name]}: ${exact(part[name])} (${details[name]})`),
    part.left < 0 ? `- Prejuízo: ${exact(-part.left)}` : `- Sobra: ${exact(part.left)}`,
    "",
    month < 0
      ? `No mês inteiro, prejuízo de ${money(-month)}.`
      : `No mês inteiro, ${remains(month)}.`,
    ...tags.map(({ price, words }) => `${exact(price)} ${words}, com ${subscribers(clients)}.`),
    even === null
      ? `A ${exact(plan.price)}, nenhum número de assinantes paga as contas.`
      : `A ${exact(plan.price)}, as contas se pagam a partir de ${subscribers(even)}.`,
    ...(needed === null
      ? []
      : [`A ${exact(plan.price)}, para sobrar ${exact(goal)} por mês: ${subscribers(needed)}.`]),
    "",
    `Preços lidos em ${READ_ON}. O AgendaIA ainda não atendeu nenhum negócio de verdade.`,
  ].join("\n");
}
