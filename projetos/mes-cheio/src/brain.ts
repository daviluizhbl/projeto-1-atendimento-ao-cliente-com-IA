// O que passa pela cabeça de um cliente: o que ele quer, o que acha que tem marcado e o que responde
// a cada frase do robô. Aqui não há rede nem relógio: quem demora e escreve é `person.ts`.

import { pick, type Random } from "../../comum/sorteio.ts";
import {
  isSame,
  keepWhatWasTold,
  learn,
  revise,
  wasTold,
  type News,
  type Told,
} from "./beliefs.ts";
import { addDays, daysBetween, instantOf, localOf } from "./local.ts";
import {
  ANOTHER,
  CANNOT,
  COMPLAINTS,
  dayWords,
  GIVE_UP,
  GREETINGS,
  NO_THANKS,
  NOTED,
  noTo,
  QUESTIONS,
  THANKS,
  timeWords,
  WANT_PERSON,
  wantToBook,
  wantToChange,
  yesTo,
} from "./phrases.ts";
import type { Change, Choice, Path, Saying, Subject, Visit } from "./reading.ts";
import { professionalNamed, serviceNamed } from "./rules.ts";
import type { Professional, Service, Shop } from "./shop.ts";
import { chance } from "./streams.ts";
import { HOUR } from "./timeline.ts";

/** Quando a pessoa queria. Nulo: tanto faz. */
export interface Wish {
  date: string | null;
  minute: number | null;
}

export type Goal =
  | { kind: "book"; service: Service; professional: Professional | null; wish: Wish }
  | { kind: "reschedule"; visit: Visit; wish: Wish }
  | { kind: "cancel"; visit: Visit }
  | { kind: "ask"; about: Subject; then: Goal | null }
  | { kind: "complain" }
  | { kind: "stop" }
  | { kind: "resume" };

/** Um jeito de ser, em chances de 0 a 1. */
export interface Traits {
  /** Responde com o número da lista, e não com palavras. */
  numbers: number;
  /** Já chega dizendo tudo em uma frase. */
  direct: number;
  /** Agradece quando termina. */
  polite: number;
  /** Diz "não" ao resumo que ela mesma montou. */
  fickle: number;
  /** Não responde ao lembrete. */
  ignores: number;
}

export interface Mind {
  visits: Visit[];
  /** O que ouviu de alguém, e não leu. */
  told: Told[];
  goal: Goal | null;
  /** O dia e o horário que escolheu ou escreveu: é o que espera ver em seguida. */
  chosen: { date?: string; at?: number };
  /** O horário que aceitou trocar. */
  moving: Visit | null;
  /** O que escrever para corrigir o que o robô entendeu errado. */
  correction: string | null;
  /**
   * Há o que explique o robô se perder: ela escreveu com erro, demorou horas para ler ou responder,
   * deixou de receber uma resposta, a equipe mudou a agenda dela no meio, ou ele acabou de dizer que
   * não entendeu. Aí ninguém estranha o que vier.
   */
  isExcused: boolean;
  /** Teve de adivinhar qual dos horários dela a equipe mudou: o aviso só diz o novo. */
  isGuessing: boolean;
  /** Acabou de dizer que não quer mais nada. */
  isLeaving: boolean;
  /** O que acabou de responder a um aviso que não perguntava nada. */
  replied: string | null;
  /** Falaram que alguém da equipe continua por ali. */
  withTeam: boolean;
  optedOut: boolean;
  /** Quantos tropeços ainda aguenta antes de ligar ou desistir. */
  patience: number;
}

export const freshMind = (): Mind => ({
  visits: [],
  told: [],
  goal: null,
  chosen: {},
  moving: null,
  correction: null,
  isExcused: false,
  isGuessing: false,
  isLeaving: false,
  replied: null,
  withTeam: false,
  optedOut: false,
  patience: 4,
});

/** Soube por telefone, no balcão ou pela tela da página: não precisa ler nada para acreditar. */
export function hear(mind: Mind, news: News, now: number): void {
  mind.visits = revise(mind.visits, news);
  mind.told.push({ ...news, at: now });
  const goal = follow(mind.goal, news);
  if (mind.goal && !goal) mind.chosen = {};
  mind.goal = goal;
}

/** O que ela ia fazer com um horário que mudou passa a ser com o novo. Se ele sumiu, com nenhum. */
export function follow(goal: Goal | null, { gone, gained }: News): Goal | null {
  const isAbout = (goal?.kind === "cancel" || goal?.kind === "reschedule") && gone !== undefined;
  if (!isAbout || !isSame(goal.visit, gone)) return goal;
  return gained ? { ...goal, visit: gained } : null;
}

/** Uma pergunta de sim ou não que a pessoa respondeu com "sim". */
export type Accepted =
  Change | { kind: "attendance"; visit: Visit } | { kind: "offer"; visit: Visit; cents: number };

export interface Reaction {
  /** O que escreve, uma mensagem por item. */
  says: string[];
  /** Se fica esperando resposta. */
  expects: boolean;
  accepts?: Accepted;
  /** Cansou do robô, ou ele mandou falar com o estabelecimento: liga. */
  calls?: true;
  /** O que leu e não faz sentido para ela. */
  odd: { rule: string; detail: string }[];
}

export interface Context {
  now: number;
  random: Random;
  traits: Traits;
  /** Se o negócio costuma estar aberto nessa hora. Todo mundo sabe, mais ou menos. */
  isOpen: (at: number) => boolean;
  shop: Shop;
}

/** "Às 8h30", onde só se abre às 18, é da noite: quem quer de manhã precisa dizer. */
function isDoubtful({ isOpen }: Context, date: string, minute: number): boolean {
  const at = instantOf(date, minute);
  return !isOpen(at) || isOpen(at + 12 * HOUR);
}

const silence = (): Reaction => ({ says: [], expects: false, odd: [] });

/** A primeira mensagem, com o que ela quer na cabeça. */
export function open(mind: Mind, context: Context): Reaction {
  const { now, random, traits } = context;
  const { goal } = mind;
  const reaction = { ...silence(), expects: true };
  mind.chosen = {};
  mind.correction = null;
  mind.replied = null;
  mind.patience = 4;
  if (!goal) return silence();
  const say = (text: string) => ({ ...reaction, says: [text] });
  switch (goal.kind) {
    case "book":
    case "reschedule": {
      if (goal.kind === "book" && chance(random, 0.4)) return say(pick(random, GREETINGS));
      const isDirect = chance(random, traits.direct);
      if (!isDirect) {
        return say(
          goal.kind === "book" ? wantToBook(random, {}) : wantToChange(random, "reschedule", {}),
        );
      }
      const { date, minute } = goal.wish;
      const { date: today } = localOf(now);
      const day = date !== null && chance(random, 0.85) ? dayWords(random, date, today) : undefined;
      const time =
        day && date && minute !== null && chance(random, 0.8)
          ? timeWords(random, minute, isDoubtful(context, date, minute))
          : undefined;
      if (day && date) mind.chosen.date = date;
      if (time && date && minute !== null) mind.chosen.at = instantOf(date, minute);
      if (goal.kind === "reschedule") return say(wantToChange(random, "reschedule", { day, time }));
      const service = chance(random, 0.9) ? goal.service.name : undefined;
      const professional =
        goal.professional && chance(random, 0.7) ? firstName(goal.professional.name) : undefined;
      return say(wantToBook(random, { service, professional, day, time }));
    }
    case "cancel":
      return say(wantToChange(random, "cancel", {}));
    case "ask":
      return say(pick(random, QUESTIONS[goal.about]));
    case "complain":
      return say(pick(random, COMPLAINTS));
    case "stop":
      return say(pick(random, ["PARAR", "parar", "Parar", "não quero mais receber lembretes"]));
    case "resume":
      return say(pick(random, ["RECEBER", "receber", "quero receber lembretes"]));
  }
}

const firstName = (name: string): string => name.split(" ")[0] ?? name;

/** O que ela faz depois de ler tudo o que chegou. */
export function react(mind: Mind, sayings: readonly Saying[], context: Context): Reaction {
  const reaction = silence();
  const hadGoal = mind.goal !== null;
  // Escreveu com erro, por exemplo: aí é natural que ele não tenha entendido.
  const hasTripped = mind.isExcused;
  if (sayings.some(({ kind }) => EXPLAINS.has(kind))) mind.isExcused = true;
  catchUp(mind, context.now);
  for (const saying of sayings) absorb(mind, saying, reaction);
  if (!hasTripped) reaction.odd.push(...findDeafness(mind, sayings));
  mind.isLeaving = false;
  mind.replied = null;
  if (mind.withTeam) return reaction;
  // Uma pergunta que já teve desfecho, na mesma leva de mensagens, não espera resposta.
  const settled = sayings.findLastIndex(({ kind }) => SETTLED.has(kind));
  const recent = sayings.slice(settled + 1);
  const question = recent
    .filter((saying, index) => !isOldNews(mind, saying, recent.slice(index + 1)))
    .findLast(isQuestion);
  if (question) answer(mind, question, context, reaction);
  const isDone = hadGoal && mind.goal === null && reaction.says.length === 0;
  if (isDone && chance(context.random, context.traits.polite)) {
    reaction.says.push(pick(context.random, THANKS));
  }
  const notice = recent.findLast(isNotice);
  const isFree = !question && !hadGoal && mind.goal === null;
  if (notice && isFree) answerNotice(mind, notice, context, reaction);
  if (mind.patience <= 0 && mind.goal) return giveUp(mind, context, reaction);
  return reaction;
}

/** O que ela disse foi claro, e a resposta do robô mostra que ele não ouviu. */
function findDeafness({ isLeaving, replied }: Mind, sayings: readonly Saying[]): Reaction["odd"] {
  // Mandou áudio, e o robô avisou que não ouve áudio.
  if (sayings.some(({ kind }) => kind === "unreadable")) return [];
  const isLost = sayings.some(({ kind }) => kind === "misunderstood");
  const showsMenu = sayings.some(
    (saying) => saying.kind === "paths" && saying.intro === "Como posso ajudar?",
  );
  if (isLeaving && isLost) {
    const detail = "ela disse que não queria mais nada";
    return [{ rule: "o robô não a deixou ir embora", detail }];
  }
  if (replied === null || !(isLost || showsMenu)) return [];
  return [{ rule: "o robô não entendeu a resposta a um aviso", detail: `ela disse "${replied}"` }];
}

/** O tempo passou enquanto ela pensava: o que era ontem passa a ser hoje, e o que passou, passou. */
function catchUp(mind: Mind, now: number): void {
  const { goal, chosen } = mind;
  const today = localOf(now).date;
  if (isTimed(goal) && goal.wish.date && goal.wish.date < today) goal.wish.date = today;
  if (chosen.date && chosen.date < today) chosen.date = undefined;
  if ((goal?.kind === "reschedule" || goal?.kind === "cancel") && goal.visit.at <= now) {
    mind.goal = null;
    mind.chosen = {};
    // O que está na tela foi escrito quando ainda dava tempo.
    mind.isExcused = true;
  }
}

/** Lido junto de uma pergunta, explica que ela não faça sentido: o robô se perdeu, ou a agenda mudou. */
const EXPLAINS: ReadonlySet<Saying["kind"]> = new Set(["misunderstood", "unreadable", "notice"]);
const SETTLED: ReadonlySet<Saying["kind"]> = new Set(["booked", "won", "rescheduled", "cancelled"]);

type Question = Extract<
  Saying,
  {
    kind:
      | "paths"
      | "services"
      | "professionals"
      | "days"
      | "times"
      | "nearest"
      | "nothing"
      | "which"
      | "summary"
      | "attendance"
      | "offer";
  }
>;

const ASKS: ReadonlySet<Saying["kind"]> = new Set<Question["kind"]>([
  "paths",
  "services",
  "professionals",
  "days",
  "times",
  "nearest",
  "nothing",
  "which",
  "summary",
  "attendance",
  "offer",
]);

export const isQuestion = (saying: Saying): saying is Question => ASKS.has(saying.kind);

type Notice = Extract<Saying, { kind: "notice" }>;
const isNotice = (saying: Saying): saying is Notice => saying.kind === "notice";

/** O lembrete de um horário que, ela já sabe, mudou depois que a mensagem saiu. */
function isOldNews(mind: Mind, saying: Saying, later: readonly Saying[]): boolean {
  if (saying.kind !== "attendance") return false;
  const { visit } = saying;
  if (mind.visits.some((each) => isSame(each, visit))) return false;
  return wasTold(mind.told, saying, visit) || later.some(isNotice);
}

/** O que a frase muda no que ela sabe, antes de pensar em responder. */
function absorb(mind: Mind, saying: Saying, reaction: Reaction): void {
  // Mesmo que o "sim" fosse a outra pergunta, ela sabe o que tinha pedido para mudar.
  const moving = mind.moving ?? (mind.goal?.kind === "reschedule" ? mind.goal.visit : null);
  const { visits, isAmbiguous } = learn(mind.visits, saying, moving);
  mind.visits = keepWhatWasTold(visits, mind.told, saying);
  if (isAmbiguous) {
    mind.isGuessing = true;
    reaction.odd.push({
      rule: "aviso de mudança não diz qual horário mudou",
      detail: "a pessoa tinha mais de um horário do mesmo serviço",
    });
  }
  const { kind } = saying;
  if (SETTLED.has(kind)) {
    mind.goal = null;
    mind.chosen = {};
    mind.moving = null;
  }
  if (kind === "notice" && concerns(mind.goal, saying.visit, saying.change)) mind.goal = null;
  if (kind === "answer" && mind.goal?.kind === "ask") mind.goal = mind.goal.then;
  if (kind === "handoff") mind.withTeam = true;
  if (kind === "stopped") {
    mind.optedOut = true;
    if (mind.goal?.kind === "stop") mind.goal = null;
  }
  if (kind === "resumed") {
    mind.optedOut = false;
    if (mind.goal?.kind === "resume") mind.goal = null;
  }
  if (kind === "misunderstood" || kind === "unreadable") mind.patience -= 1;
  if (kind === "remark" && saying.text.startsWith("Esse horário acabou de ser ocupado")) {
    mind.chosen = {};
    mind.patience -= 1;
  }
}

/** Se o aviso da equipe já resolve o que ela ia pedir. */
function concerns(
  goal: Goal | null,
  visit: Visit,
  change: "booked" | "rescheduled" | "cancelled",
): boolean {
  if (!goal) return false;
  if (goal.kind === "cancel") return change === "cancelled" && isSame(goal.visit, visit);
  if (goal.kind === "reschedule")
    return change !== "booked" && goal.visit.service === visit.service;
  return goal.kind === "book" && change === "booked" && goal.service.name === visit.service;
}

function answer(mind: Mind, question: Question, context: Context, reaction: Reaction): void {
  const { random, traits, now } = context;
  const { goal } = mind;
  const say = (text: string): void => {
    reaction.says.push(text);
    reaction.expects = true;
  };
  const choose = <Value>(choice: Choice<Value>, words: string): void =>
    say(chance(random, traits.numbers) ? String(choice.number) : words);

  switch (question.kind) {
    case "attendance":
      return answerAttendance(mind, question.visit, context, reaction);
    case "offer":
      return answerOffer(question, context, reaction);
    case "summary":
      return answerSummary(mind, question.change, context, reaction);
    case "paths":
      return answerPaths(mind, question, context, reaction);
    case "services": {
      if (goal?.kind !== "book")
        return stray(mind, reaction, "perguntou o serviço a quem não ia marcar");
      const choice = question.choices.find(({ value }) => value.name === goal.service.name);
      if (!choice) return stray(mind, reaction, "o serviço que ela quer não está na lista");
      return choose(choice, goal.service.name.toLowerCase());
    }
    case "professionals": {
      if (goal?.kind !== "book")
        return stray(mind, reaction, "perguntou com quem a quem não ia marcar");
      const wanted = goal.professional?.name ?? null;
      const choice = question.choices.find(({ value }) => value === wanted);
      if (!choice) return stray(mind, reaction, "quem ela quer não está na lista");
      return choose(choice, wanted === null ? "tanto faz" : firstName(wanted));
    }
    case "which": {
      const target = goal?.kind === "cancel" || goal?.kind === "reschedule" ? goal.visit : null;
      const choice = target && question.choices.find(({ value }) => isSame(value, target));
      if (choice) return say(String(choice.number));
      if (target && !mind.isExcused) {
        reaction.odd.push({
          rule: "a lista de horários não tem o que a pessoa sabe que tem",
          detail: target.service,
        });
      }
      return stray(mind, reaction, "perguntou qual horário a quem não ia mudar nenhum");
    }
    case "days":
      return answerDays(mind, question, context, reaction);
    case "times":
      return answerTimes(mind, question, context, reaction);
    case "nearest": {
      if (goal?.kind !== "book" && goal?.kind !== "reschedule") {
        return stray(mind, reaction, "ofereceu horários a quem não ia marcar");
      }
      expect(mind, question.wanted, reaction);
      const nearest = closest(question.choices, question.wanted);
      const isFar = Math.abs(nearest.value - question.wanted) > 5 * HOUR;
      if (isFar && chance(random, 0.4)) return writeDay(mind, goal, context, reaction);
      mind.chosen = { at: nearest.value };
      const { date, minute } = localOf(nearest.value);
      const today = localOf(now).date;
      return choose(nearest, `${dayWords(random, date, today)} às ${clockWords(minute)}`);
    }
    case "nothing": {
      mind.patience -= 1;
      if (goal?.kind !== "book" && goal?.kind !== "reschedule") return;
      if (chance(random, 0.4)) return say(pick(random, WANT_PERSON));
      return writeDay(mind, goal, context, reaction);
    }
  }
}

const clockWords = (minute: number): string =>
  `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;

/** A pergunta não tem nada a ver com o que ela quer: volta ao começo. */
function stray(mind: Mind, reaction: Reaction, detail: string): void {
  if (!mind.goal) return;
  if (!mind.isExcused) reaction.odd.push({ rule: "o robô foi por outro caminho", detail });
  mind.patience -= 1;
  reaction.says.push("menu");
  reaction.expects = true;
}

type TimedGoal = Extract<Goal, { kind: "book" | "reschedule" }>;
const isTimed = (goal: Goal | null): goal is TimedGoal =>
  goal?.kind === "book" || goal?.kind === "reschedule";

/** O horário que o robô entendeu é o que ela disse? */
function expect({ chosen: { at }, isExcused }: Mind, understood: number, reaction: Reaction): void {
  if (at === undefined || at === understood || isExcused) return;
  reaction.odd.push({
    rule: "o robô entendeu outro horário",
    detail: `ela disse ${momentOf(at)}, e ele leu ${momentOf(understood)}`,
  });
}

function misreadDay({ chosen, isExcused }: Mind, understood: string, reaction: Reaction): void {
  if (isExcused) return;
  reaction.odd.push({
    rule: "o robô entendeu outro dia",
    detail: `ela disse ${chosen.date}, e ele leu ${understood}`,
  });
}

const momentOf = (at: number): string => {
  const { date, minute } = localOf(at);
  return `${date} ${clockWords(minute)}`;
};

const closest = (choices: readonly Choice<number>[], wanted: number): Choice<number> =>
  choices.reduce((best, each) =>
    Math.abs(each.value - wanted) < Math.abs(best.value - wanted) ? each : best,
  );

function answerDays(
  mind: Mind,
  { choices, fullDate }: Extract<Saying, { kind: "days" }>,
  context: Context,
  reaction: Reaction,
): void {
  const { random, traits, now } = context;
  const { goal, chosen } = mind;
  if (!isTimed(goal)) return stray(mind, reaction, "perguntou o dia a quem não ia marcar");
  if (fullDate && chosen.date && fullDate !== chosen.date) misreadDay(mind, fullDate, reaction);
  const today = localOf(now).date;
  const { wish } = goal;
  const isListed = choices.some(({ value }) => value === wish.date);
  if (wish.date && !isListed && wish.date !== fullDate && wish.date >= today) {
    return writeDay(mind, goal, context, reaction, wish.date);
  }
  const choice = wish.date
    ? choices.reduce((best, each) =>
        gap(each.value, wish.date) < gap(best.value, wish.date) ? each : best,
      )
    : pick(random, choices.slice(0, 4));
  if (fullDate === wish.date) mind.patience -= 0.5;
  wish.date = choice.value;
  mind.chosen = { date: choice.value };
  const isByNumber = chance(random, traits.numbers);
  reaction.says.push(isByNumber ? String(choice.number) : dayWords(random, choice.value, today));
  reaction.expects = true;
}

const gap = (date: string, wanted: string | null): number =>
  wanted === null ? 0 : Math.abs(daysBetween(date, wanted));

/** Escreve um dia: o que queria ou, se não deu, um pouco depois. */
function writeDay(
  mind: Mind,
  goal: TimedGoal,
  context: Context,
  reaction: Reaction,
  date?: string,
): void {
  const { random, now } = context;
  const today = localOf(now).date;
  const base = goal.wish.date && goal.wish.date > today ? goal.wish.date : today;
  const next = date ?? addDays(base, pick(random, [1, 1, 2, 3, 7]));
  if (!date) mind.patience -= 1;
  goal.wish.date = next;
  mind.chosen = { date: next };
  reaction.says.push(dayWords(random, next, today));
  reaction.expects = true;
}

function answerTimes(
  mind: Mind,
  { date, choices }: Extract<Saying, { kind: "times" }>,
  context: Context,
  reaction: Reaction,
): void {
  const { random, traits } = context;
  const { goal, chosen } = mind;
  if (!isTimed(goal)) return stray(mind, reaction, "mostrou horários a quem não ia marcar");
  if (chosen.date && chosen.date !== date) {
    misreadDay(mind, date, reaction);
    mind.patience -= 1;
    return writeDay(mind, goal, context, reaction, chosen.date);
  }
  const { minute } = goal.wish;
  const choice =
    minute === null ? pick(random, choices) : closest(choices, instantOf(date, minute));
  const isExact = minute !== null && choice.value === instantOf(date, minute);
  reaction.expects = true;
  // Quem quer outra hora escreve, e muita gente quer.
  if (minute !== null && !isExact && chance(random, 0.35)) {
    mind.chosen = { date, at: instantOf(date, minute) };
    goal.wish.minute = null;
    reaction.says.push(timeWords(random, minute, isDoubtful(context, date, minute)));
    return;
  }
  const isFar = minute !== null && Math.abs(choice.value - instantOf(date, minute)) > 4 * HOUR;
  if (isFar && chance(random, 0.5)) return writeDay(mind, goal, context, reaction);
  mind.chosen = { date, at: choice.value };
  const words = timeWords(random, localOf(choice.value).minute);
  reaction.says.push(chance(random, traits.numbers) ? String(choice.number) : words);
}

function answerSummary(mind: Mind, change: Change, context: Context, reaction: Reaction): void {
  const { random, traits } = context;
  const { goal, chosen } = mind;
  reaction.expects = true;
  const problem = mismatch(goal, chosen.at, change);
  if (problem) {
    if (!mind.isExcused) {
      reaction.odd.push({ rule: "o resumo não é o que a pessoa pediu", detail: problem.detail });
    }
    mind.patience -= 1;
    mind.correction = problem.correction ?? null;
    reaction.says.push(noTo(random, change.kind));
    return;
  }
  if (chance(random, traits.fickle)) {
    mind.chosen = {};
    if (goal?.kind === "cancel") mind.goal = null;
    reaction.says.push(noTo(random, change.kind));
    return;
  }
  if (change.kind === "reschedule") mind.moving = change.from;
  reaction.accepts = change;
  reaction.says.push(yesTo(random, change.kind));
}

interface Mismatch {
  detail: string;
  /** O que escrever depois do "não", se dá para dizer em uma palavra. */
  correction?: string;
}

/** Em que o resumo difere do que ela quer, ou nulo se é isso mesmo. */
function mismatch(
  goal: Goal | null,
  chosenAt: number | undefined,
  change: Change,
): Mismatch | null {
  if (change.kind === "cancel") {
    if (goal?.kind !== "cancel") return { detail: "cancelar sem ela ter pedido" };
    return isSame(goal.visit, change.visit) ? null : { detail: "cancelar outro horário" };
  }
  const at = change.kind === "book" ? change.visit.at : change.to.at;
  if (chosenAt !== undefined && chosenAt !== at) {
    return { detail: `ela escolheu ${momentOf(chosenAt)}, e o resumo diz ${momentOf(at)}` };
  }
  if (change.kind === "reschedule") {
    if (goal?.kind !== "reschedule") return { detail: "remarcar sem ela ter pedido" };
    return isSame(goal.visit, change.from) ? null : { detail: "remarcar outro horário" };
  }
  if (goal?.kind !== "book") return { detail: "marcar sem ela ter pedido" };
  const { service, professional } = change.visit;
  if (service !== goal.service.name) {
    const wanted = goal.service.name;
    return {
      detail: `ela quer ${wanted}, e o resumo diz ${service}`,
      correction: wanted.toLowerCase(),
    };
  }
  if (goal.professional && goal.professional.name !== professional) {
    const wanted = goal.professional.name;
    return {
      detail: `ela quer ${wanted}, e o resumo diz ${professional}`,
      correction: `com ${firstName(wanted)}`,
    };
  }
  return change.cents === goal.service.cents ? null : { detail: "o preço não é o da tabela" };
}

/** Um aviso que não pergunta nada. A maioria só lê; uns agradecem, e uns poucos não podem. */
function answerNotice(
  mind: Mind,
  notice: Notice,
  { random, shop, now }: Context,
  reaction: Reaction,
): void {
  const { change, visit } = notice;
  const mood = random();
  const say = (text: string): void => {
    mind.replied = text;
    reaction.says.push(text);
  };
  if (mood < 0.2) return say(pick(random, NOTED));
  // O que já se combinou por telefone não tem o que discutir.
  const isSettled = change === "booked" || wasTold(mind.told, notice, visit);
  if (isSettled || mood > 0.4 || visit.at <= now) return;
  if (change === "rescheduled") {
    mind.goal = backOutOf(visit, random);
    reaction.expects = true;
    return say(pick(random, CANNOT));
  }
  const service = serviceNamed(shop, visit.service);
  if (!service) return;
  const wish = { date: addDays(localOf(visit.at).date, pick(random, [0, 1, 2, 3])), minute: null };
  const professional = professionalNamed(shop, visit.professional) ?? null;
  mind.goal = { kind: "book", service, professional, wish };
  mind.patience = 4;
  reaction.expects = true;
  say(pick(random, ANOTHER));
}

/** Não vai poder ir: desiste do horário ou pede outro. */
const backOutOf = (visit: Visit, random: Random): Goal =>
  chance(random, 0.5)
    ? { kind: "cancel", visit }
    : {
        kind: "reschedule",
        visit,
        wish: { date: addDays(localOf(visit.at).date, pick(random, [1, 2, 3])), minute: null },
      };

function answerAttendance(mind: Mind, visit: Visit, context: Context, reaction: Reaction): void {
  const { random, traits } = context;
  if (!mind.visits.some((each) => isSame(each, visit))) {
    mind.visits = [...mind.visits, visit];
    if (!mind.isExcused) {
      reaction.odd.push({
        rule: "o lembrete fala de um horário que a pessoa não sabe que tem",
        detail: `${visit.service}, ${momentOf(visit.at)}`,
      });
    }
  }
  if (chance(random, traits.ignores)) return;
  reaction.expects = true;
  if (chance(random, 0.92)) {
    reaction.accepts = { kind: "attendance", visit };
    reaction.says.push(yesTo(random, "attendance"));
    return;
  }
  mind.goal = backOutOf(visit, random);
  mind.chosen = {};
  mind.patience = 4;
  reaction.says.push(noTo(random, "attendance"));
}

function answerOffer(
  { visit, cents }: Extract<Saying, { kind: "offer" }>,
  { random }: Context,
  reaction: Reaction,
): void {
  const mood = random();
  if (mood > 0.9) return;
  reaction.expects = true;
  if (mood > 0.65) {
    reaction.says.push(noTo(random, "offer"));
    return;
  }
  reaction.accepts = { kind: "offer", visit, cents };
  reaction.says.push(yesTo(random, "offer"));
}

/** Recusas que mandam a pessoa falar com o negócio. */
const CALL = /já passou\. Fale com o estabelecimento|muitos horários marcados/;

function answerPaths(
  mind: Mind,
  { intro, choices }: Extract<Saying, { kind: "paths" }>,
  context: Context,
  reaction: Reaction,
): void {
  const { random, traits, now } = context;
  const { goal } = mind;
  if (!goal) return;
  if (CALL.test(intro)) {
    reaction.calls = true;
    return;
  }
  if (intro === "Você não tem horário marcado por aqui." && goal.kind !== "book") {
    const visit = "visit" in goal ? `${goal.visit.service}, ${momentOf(goal.visit.at)}` : "";
    if (!mind.isExcused) {
      reaction.odd.push({
        rule: "o robô diz que não há horário, e a pessoa sabe que tem",
        detail: visit,
      });
    }
    reaction.calls = true;
    return;
  }
  if (goal.kind === "ask" || goal.kind === "stop" || goal.kind === "resume") {
    mind.patience -= 1;
    const again = open(mind, context);
    reaction.says.push(...again.says);
    reaction.expects = true;
    return;
  }
  const has = (path: Path) => choices.find(({ value }) => value === path);
  const choose = (path: Path, words: string): void => {
    const choice = has(path);
    const isByNumber = choice && chance(random, traits.numbers);
    reaction.says.push(isByNumber ? String(choice.number) : words);
    reaction.expects = true;
  };
  if (goal.kind === "complain") return choose("human", pick(random, WANT_PERSON));
  if (isTimed(goal) && has("same_day")) {
    mind.chosen = {};
    if (mind.correction) {
      reaction.says.push(mind.correction);
      reaction.expects = true;
      mind.correction = null;
      return;
    }
    if (chance(random, 0.12)) {
      mind.goal = null;
      mind.isLeaving = true;
      reaction.says.push(pick(random, NO_THANKS));
      reaction.expects = true;
      return;
    }
    if (chance(random, 0.5)) {
      goal.wish.minute = null;
      return choose("same_day", "outro horário no mesmo dia");
    }
    const { date: today } = localOf(now);
    goal.wish.date = addDays(goal.wish.date ?? today, pick(random, [1, 2, 3]));
    return choose("other_day", "outro dia");
  }
  // "Não" ao próprio resumo de cancelamento leva a outro menu, sem o que ela queria.
  if (goal.kind === "book") return choose("book", "agendar");
  return choose(goal.kind, goal.kind === "cancel" ? "cancelar" : "remarcar");
}

function giveUp(mind: Mind, { random }: Context, reaction: Reaction): Reaction {
  mind.patience = 4;
  if (chance(random, 0.6)) return { ...silence(), odd: reaction.odd, calls: true };
  mind.goal = null;
  const says = chance(random, 0.5) ? [pick(random, GIVE_UP)] : [];
  return { ...silence(), odd: reaction.odd, says, expects: says.length > 0 };
}
