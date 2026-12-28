import {
  BRACKETS,
  INSS,
  IOF,
  META,
  OFFERS,
  PAYROLL_SHARE,
  WAGE,
  type AiModel,
  type Answers,
  type Offer,
  type Receiving,
} from "./research.ts";

// A conta do preço. Funções puras, em reais por mês: do que um cliente usa ao que sobra dele.

/** Como os clientes de um negócio marcam. */
export interface Habits {
  /** Que parte dos horários é marcada pelo robô, de 0 a 1. */
  byRobot: number;
  /** Mensagens do robô até marcar. */
  messages: number;
  /** Conversas que só perguntam alguma coisa, a cada 100 horários marcados. */
  questions: number;
  /** Lembretes por horário. */
  reminders: number;
}

export interface Plan extends Habits {
  /** Quanto cada negócio paga. */
  price: number;
  /** Horários que cada negócio marca. */
  bookings: number;
  model: Pick<AiModel, "input" | "output">;
  /** Tokens de cada mensagem que a IA lê. */
  reading: { input: number; output: number };
  dollar: number;
  receiving: Pick<Receiving, "each" | "share">;
  /** Se quem paga as mensagens à Meta é o próprio negócio. */
  isMetaPaidByClient: boolean;
  /** Servidor, contador e o resto que não depende de quantos clientes há. */
  fixed: number;
}

export interface Usage {
  /** Respostas dentro da conversa: as mil primeiras são grátis. */
  replies: number;
  /** Lembretes, avisos e códigos: sempre pagos. */
  templates: number;
  /** Mensagens que a IA lê. */
  readings: number;
}

/** O que um negócio gasta em um mês. */
export function usageOf(plan: Habits & Pick<Plan, "bookings">): Usage {
  const { bookings, byRobot, messages, questions, reminders } = plan;
  const byTalking = bookings * byRobot;
  const asking = (bookings * questions) / 100;
  return {
    replies: byTalking * messages + asking,
    // Quem marca pela página recebe um código, e quem a equipe marca, um aviso.
    templates: bookings * reminders + (bookings - byTalking),
    readings: byTalking + asking,
  };
}

const PER_MILLION = 1_000_000;

/** Uma mensagem lida pela IA, em reais. */
export const readingCost = ({
  model,
  reading,
  dollar,
}: Pick<Plan, "model" | "reading" | "dollar">) =>
  ((reading.input * model.input + reading.output * model.output) / PER_MILLION) *
  dollar *
  (1 + IOF);

export const metaCost = ({ replies, templates }: Usage): number =>
  (templates + Math.max(0, replies - META.freeReplies)) * META.message;

// ─── Imposto ────────────────────────────────────────────────────────────────

/** O maior ano que cabe no Simples. */
export const SIMPLES_LIMIT = BRACKETS.at(-1)?.upTo ?? 0;

/** A parte da receita que vai para o Simples, com os últimos doze meses iguais a este. */
export function taxRate(monthly: number): number {
  const year = monthly * 12;
  const bracket = BRACKETS.find(({ upTo }) => year <= upTo) ?? BRACKETS.at(-1);
  if (!bracket) return 0;
  return year > 0 ? bracket.rate - bracket.deduction / year : bracket.rate;
}

/** O INSS da retirada que mantém a empresa no Anexo III. Sem receita, não há retirada. */
export function ownerInss(monthly: number): number {
  if (monthly <= 0) return 0;
  const salary = Math.max(WAGE.minimum, monthly * PAYROLL_SHARE);
  return Math.min(salary, WAGE.ceiling) * INSS;
}

// ─── O mês ──────────────────────────────────────────────────────────────────

/** Para onde vai o dinheiro. As partes somam `revenue`. */
export interface Split {
  revenue: number;
  meta: number;
  ai: number;
  receiving: number;
  /** Simples e INSS do dono. */
  taxes: number;
  fixed: number;
  /** O que sobra. Negativo quando o mês dá prejuízo. */
  left: number;
}

/** O que cada negócio custa antes de imposto e contas fixas. */
export function directCosts(plan: Plan): Pick<Split, "meta" | "ai" | "receiving"> {
  const usage = usageOf(plan);
  return {
    meta: plan.isMetaPaidByClient ? 0 : metaCost(usage),
    ai: usage.readings * readingCost(plan),
    receiving: plan.receiving.each + plan.price * plan.receiving.share,
  };
}

/** O mês inteiro com `clients` negócios iguais. */
export function monthWith(plan: Plan, clients: number): Split {
  const { meta, ai, receiving } = directCosts(plan);
  const revenue = plan.price * clients;
  const part = {
    ...{ meta: meta * clients, ai: ai * clients, receiving: receiving * clients },
    taxes: revenue * taxRate(revenue) + ownerInss(revenue),
    fixed: plan.fixed,
  };
  const spent = Object.values(part).reduce((total, value) => total + value, 0);
  return { revenue, ...part, left: revenue - spent };
}

/** O mesmo mês, dividido por cliente. */
export function perClient(plan: Plan, clients: number): Split {
  const month = monthWith(plan, clients);
  const share = (value: number) => value / clients;
  return {
    ...{ revenue: share(month.revenue), meta: share(month.meta), ai: share(month.ai) },
    ...{ receiving: share(month.receiving), taxes: share(month.taxes) },
    ...{ fixed: share(month.fixed), left: share(month.left) },
  };
}

/** O primeiro número entre os dois em que vale uma condição que, uma vez verdadeira, não deixa de ser. */
function firstWhere(
  holds: (value: number) => boolean,
  lowest: number,
  highest: number,
): number | null {
  if (holds(lowest)) return lowest;
  if (!holds(highest)) return null;
  let [low, high] = [lowest, highest];
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (holds(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** As receitas de um mês em que o INSS ou o Simples muda de regra. Entre duas, a sobra é uma reta. */
const BENDS = [
  ...[WAGE.minimum, WAGE.ceiling].map((salary) => salary / PAYROLL_SHARE),
  ...BRACKETS.map(({ upTo }) => upTo / 12),
].sort((a, b) => a - b);

/** Com quantos clientes sobra pelo menos `goal` por mês. Nulo se não chega dentro do Simples. */
export function clientsFor(plan: Plan, goal: number): number | null {
  if (plan.price <= 0) return null;
  const reaches = (clients: number) => monthWith(plan, clients).left >= goal;
  let first = 1;
  for (const bend of BENDS) {
    const last = Math.floor(bend / plan.price);
    if (last < first) continue;
    // Uma reta que chega a `goal` neste trecho já chegou em uma das pontas dele.
    const found = firstWhere(reaches, first, last);
    if (found !== null) return found;
    first = last + 1;
  }
  return null;
}

export const MOST_BOOKINGS = 20_000;

/** Quantos horários por mês um cliente pode marcar antes de dar prejuízo. Nulo se não há limite. */
export function bookingsUntilLoss(plan: Plan, clients: number): number | null {
  const loses = (bookings: number) => perClient({ ...plan, bookings }, clients).left < 0;
  const first = firstWhere(loses, 0, MOST_BOOKINGS);
  return first === null ? null : Math.max(0, first - 1);
}

/** O preço, em reais inteiros, a partir do qual sobra `wanted` de cada cliente. */
export const priceFor = (plan: Plan, clients: number, wanted: number): number | null =>
  firstWhere((price) => perClient({ ...plan, price }, clients).left >= wanted, 0, 10_000);

// ─── O mercado ──────────────────────────────────────────────────────────────

const ORDER: Answers[] = ["ai", "menu", "none"];

export interface Rival extends Offer {
  /** Já com os profissionais a mais. */
  total: number;
}

/** O plano mais barato de cada empresa que atende essa equipe, com e sem robô. */
export function rivalsFor(team: number): Rival[] {
  const best = new Map<string, Rival>();
  for (const offer of OFFERS) {
    if (offer.upTo !== null && offer.upTo < team) continue;
    const total = offer.price + (offer.perExtra ?? 0) * (team - 1);
    const key = `${offer.who} ${offer.answers}`;
    const found = best.get(key);
    if (!found || total < found.total) best.set(key, { ...offer, total });
  }
  return [...best.values()].sort(
    (a, b) => ORDER.indexOf(a.answers) - ORDER.indexOf(b.answers) || a.total - b.total,
  );
}
