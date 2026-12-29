import { subSeconds } from "date-fns";
import type { ConversationCategory } from "@/generated/prisma/enums";
import type { Interpret } from "@/server/modules/ai/interpreter";
import { optIn, optOut } from "@/server/modules/customers/opt-out";
import { listUpcomingAppointments } from "@/server/modules/scheduling/appointments";
import { PriceChangedError, SlotUnavailableError } from "@/server/modules/scheduling/errors";
import type { TenantDb } from "@/server/platform/db";
import { describeHours, describePrices } from "./about";
import { describeForAi } from "./ai-context";
import {
  askAgain,
  carryOut,
  findOpenNotice,
  isNotice,
  offerChange,
  passOffer,
  turnDown,
  type Notice,
  type Offered,
  type Tell,
} from "./answers";
import { defaultMessages } from "./default-messages";
import { asksBeside, findFacts, readFacts, tell, type Fact } from "./facts";
import { advance, isRefusal, menu, type Desk, type Reply } from "./flow";
import type { Handoff } from "./handoff";
import {
  guessTopic,
  isAnswer,
  isFine,
  isMenuWord,
  isNoThanks,
  readAnswers,
  readCourtesy,
  readNumber,
  readSensitive,
} from "./keywords";
import { readNotice } from "./notices";
import type { Turn } from "./open-turn";
import type { Pending } from "./state";
import { categoryOf, judge, meaningOf, readLine, type Meaning, type Setting } from "./understand";

/** Duas mensagens seguidas sem entender: daí em diante é melhor uma pessoa. */
const MAX_MISSES = 2;
/** Dois robôs respondendo um ao outro não param nunca. Uma pessoa não chega perto disto. */
const MAX_REPLIES_PER_HOUR = 30;
/** Em menos que isto ninguém lê uma pergunta que não esperava e responde a ela. */
const READING_SECONDS = 5;

/** O que fazer com o que o cliente escreveu. */
export interface Outcome {
  /** Nulo: nada a dizer. */
  text: string | null;
  /** Ausente: a conversa continua de onde estava. */
  next?: Reply["next"];
  handoff?: Handoff;
  /** Quem esperava a equipe preferiu o menu. */
  returnsToBot?: boolean;
  /** Não entendemos. */
  missed?: boolean;
  /** Responde a um cumprimento: antes, o robô se apresenta. */
  greets?: boolean;
  /** Já gravada, na transação que mudou a agenda. */
  isSaved?: boolean;
}

/** Grava a resposta. Lança se a conversa mudou enquanto ela era montada. */
export type Save = (db: TenantDb, outcome: Outcome) => Promise<void>;

const SILENCE: Outcome = { text: null };
const isOverLimit = ({ recentReplies }: Turn): boolean => recentReplies >= MAX_REPLIES_PER_HOUR;
const HOW = "Como posso ajudar?";
const TO_BE_SURE = "Só para eu não errar:";

/**
 * Decide a resposta e devolve como gravá-la. Até lá só lê o banco, com uma exceção: o que muda
 * a agenda já grava a resposta junto, e aí não sobra nada a fazer.
 */
export async function respond(
  turn: Turn,
  interpret: Interpret | null,
  conclude: Save,
): Promise<(db: TenantDb) => Promise<void>> {
  const { settings, conversation, preference, lines, lastRead } = turn;
  const isOver = settings.tenant.status !== "active" || conversation.status === "closed";
  const isFirstContact = lastRead === null && conversation.status === "automated";
  const save: Save = async (db, outcome) => {
    // PARAR vale sempre, mesmo quando já não cabe responder.
    const confirmation = preference && (await setPreference(db, turn, preference));
    const parts = [
      !isOver && !isOverLimit(turn) && confirmation,
      outcome.text !== null &&
        (outcome.greets || isFirstContact) &&
        messageOf(turn, "greetingMessage"),
      outcome.text,
    ].filter(Boolean);
    await conclude(db, { ...outcome, text: parts.length > 0 ? parts.join("\n\n") : null });
  };

  const saidOnlyThat = preference !== undefined && lines.length === 0;
  const outcome = isOver || saidOnlyThat ? SILENCE : await converse(turn, interpret, save);
  return async (db) => {
    if (!outcome.isSaved) await save(db, outcome);
  };
}

type Message = keyof ReturnType<typeof defaultMessages>;

/** O texto que o negócio escreveu ou, na falta dele, o do sistema. */
const messageOf = ({ settings, catalog }: Turn, message: Message): string =>
  settings[message] ?? defaultMessages(catalog.business.name, settings.assistantName)[message];

async function setPreference(
  db: TenantDb,
  { desk }: Turn,
  preference: NonNullable<Turn["preference"]>,
): Promise<string> {
  const { tenantId, customer, now } = desk;
  const who = { tenantId, customerId: customer.id };
  if (preference === "resume") {
    await optIn(db, who);
    return "Pronto: você voltou a receber lembretes e avisos.";
  }
  const { leftWaitlist } = await optOut(db, who, now);
  const waitlist = leftWaitlist ? " Por isso, também saiu da lista de espera." : "";
  return `Pronto: você não vai mais receber lembretes nem avisos de vaga.${waitlist} Para voltar a receber, responda RECEBER.`;
}

async function converse(turn: Turn, interpret: Interpret | null, save: Save): Promise<Outcome> {
  const { conversation, lines, spoken } = turn;
  if (conversation.status !== "automated") return standBy(turn, save);
  if (isOverLimit(turn)) return handOff(turn, { reason: "too_many_replies" });
  if (lines.length === 0) {
    return miss(
      turn,
      "Não consigo ler áudio, imagem nem mensagem editada. Pode escrever de novo, por favor?",
    );
  }

  const said = lines.map(({ text }) => text).join("\n");
  const category = readSensitive(said);
  if (category) return handOff(turn, { reason: "sensitive", category, priority: "alta" });
  if (spoken.length === 0) return returnCourtesy(turn);
  const current = await forgetDeadNotice(turn);
  return (
    (await recallNotice(current, said)) ??
    (await answerQuestion(current, save)) ??
    (await answerUnasked(current, said)) ??
    (await followMessage(current, said, interpret))
  );
}

/**
 * O lembrete perguntou de um horário que a equipe mudou depois, ou a vaga se foi. Quem já leu
 * outra coisa não está respondendo a ele: é como se não houvesse pergunta no ar.
 */
async function forgetDeadNotice(turn: Turn): Promise<Turn> {
  const { desk, state } = turn;
  const { pending } = state;
  if (!pending || !isNotice(pending) || isAnswering(turn, pending)) return turn;
  const isAlive = (await askAgain(desk, pending)) !== null;
  return isAlive ? turn : { ...turn, pending: undefined, state: { ...state, pending: undefined } };
}

/** Com a equipe cuidando, o robô só faz o que uma palavra resolve. */
async function standBy(turn: Turn, save: Save): Promise<Outcome> {
  const { conversation, lines, pending } = turn;
  const wantsMenu = lines.some(({ text }) => isMenuWord(text));
  if (conversation.status === "waiting_human" && wantsMenu && !isOverLimit(turn)) {
    return { ...menu(HOW), returnsToBot: true };
  }
  // O lembrete e a vaga saem mesmo com a equipe na conversa, e pedem SIM ou NÃO.
  if (!pending || !isNotice(pending) || !isAnswering(turn, pending)) return SILENCE;
  const answer = answerTo(turn, pending.kind);
  // Sem o plano: quem conduz a conversa agora é a equipe.
  const aside = { ...turn, plan: undefined };
  try {
    if (answer === "yes") return await settle(aside, pending, carryOut, save);
    if (answer === "no" && pending.kind === "offer") return await pass(aside, pending, save);
    // Quem não vem precisa remarcar ou cancelar, e isso já é conversa.
    return SILENCE;
  } catch (error) {
    if (isRefusal(error)) return { text: error.publicMessage, next: {} };
    throw error;
  }
}

/** Quem agradece não espera resposta, a não ser que tenha ficado uma pergunta no ar. */
async function returnCourtesy(turn: Turn): Promise<Outcome> {
  const greetings = turn.lines.filter(({ text }) => readCourtesy(text) === "greeting");
  const isGreeting =
    greetings.length > 0 &&
    !(greetings.every(({ text }) => isFine(text)) && (await hasJustRead(turn)));
  if (!isGreeting && !turn.pending) return SILENCE;
  const open = await reopen(turn);
  if (isGreeting) return open ? introduce("Olá!", open) : { ...menu(HOW), greets: true };
  // "Ok" não confirma nada, e quem escreveu isso pode achar que sim.
  return open ? introduce("Ainda falta a sua confirmação.", open) : SILENCE;
}

/** Um aviso não vence: dá para responder a ele no dia seguinte. */
const hasJustRead = async (turn: Turn): Promise<boolean> =>
  turn.pending !== undefined || turn.justRead !== "" || (await readAnswered(turn)) !== null;

const answerTo = ({ spoken }: Turn, kind: Pending["kind"]): "yes" | "no" | null =>
  readAnswers(
    spoken.map(({ text }) => text),
    kind,
  );

/**
 * Tudo o que ela escreveu responde a esta pergunta, que já tinha chegado. A que ela não esperava
 * precisa também de tempo para ser lida: um aviso, ou o que o robô perguntou no meio de dois
 * "sim" seguidos. O resumo do que ela acabou de escolher não precisa.
 */
const isAnswering = ({ spoken, justSaid }: Turn, pending: Pending): boolean => {
  const isUnexpected = isNotice(pending) || isAnswer(justSaid);
  return spoken.every(({ answering, writtenAt, isQuoting }) => {
    if (answering?.id !== pending.messageId || answering.sentAt === null) return false;
    const { sentAt } = answering;
    const needsTime = isUnexpected && !isQuoting;
    return needsTime ? sentAt <= subSeconds(writtenAt, READING_SECONDS) : sentAt < writtenAt;
  });
};

/**
 * Um "sim" ou "não" que não responde à última pergunta da conversa pode ser a um aviso que
 * ficou para trás: outra pergunta veio depois dele, ou a equipe mexeu na conversa.
 */
async function recallNotice(turn: Turn, said: string): Promise<Outcome | null> {
  const { state, spoken, desk, options } = turn;
  const { pending } = state;
  const isAsked = spoken.some(({ answering }) => answering?.id === pending?.messageId);
  if (pending && (isNotice(pending) || isAsked)) return null;
  // Dispensou as opções que acabou de receber. Pode ser que o aviso já tenha levado um "não".
  if (options && isNoThanks(said)) return null;
  const answer = answerTo(turn, "attendance");
  if (!answer && !answerTo(turn, "offer")) return null;
  // "Seu horário mudou. Se não puder, responda por aqui": o "não" é a isto.
  if (answer === "no" && tellsNewTime(await readAnswered(turn))) return null;
  const notice = await findOpenNotice(desk);
  const open = notice && answerTo(turn, notice.kind) && (await reopen(turn, notice));
  return open ? introduce(TO_BE_SURE, open) : null;
}

/** O aviso que ela tinha acabado de ler, se foi um. */
const readAnswered = async ({ desk, lines, spoken }: Turn): ReturnType<typeof readNotice> => {
  const answered = (spoken.at(-1) ?? lines.at(-1))?.answering;
  return answered ? readNotice(desk.tenantId, answered.id) : null;
};

const tellsNewTime = (notice: Awaited<ReturnType<typeof readNotice>>): boolean =>
  notice?.change === "booked" || notice?.change === "rescheduled";

/** O "sim" ou o "não" a uma pergunta. Nulo se não foi isso que a pessoa escreveu. */
async function answerQuestion(turn: Turn, save: Save): Promise<Outcome | null> {
  const { desk, state, writtenAt } = turn;
  // Também a pergunta que já venceu: quem responde tarde precisa saber que nada foi feito.
  const { pending, plan = { goal: "book" } } = state;
  const answer = pending && answerTo(turn, pending.kind);
  if (!answer) return null;
  // O prazo de um aviso quem confere é a agenda: ela sabe explicar o que houve.
  const isOnTime = isNotice(pending) || writtenAt < pending.expiresAt;
  const isValid = isAnswering(turn, pending) && isOnTime;
  try {
    if (isValid && answer === "yes") return await settle(turn, pending, carryOut, save);
    if (isValid && pending.kind === "offer") return await pass(turn, pending, save);
    if (answer === "no" && pending.kind !== "offer" && (isValid || !isNotice(pending))) {
      return turnDown(pending, plan);
    }
    if (isNotice(pending)) {
      return turn.pending ? await resume(turn, TO_BE_SURE) : null;
    }
    // Quem já tinha respondido antes desta pode ter mudado alguma coisa.
    const intro = isAnswer(turn.justSaid)
      ? TO_BE_SURE
      : "Nada mudou ainda. Confira e responda de novo:";
    return introduce(intro, await advance(desk, plan));
  } catch (error) {
    if (!isRefusal(error)) throw error;
    // O que ela confirmou deixou de valer: mostrar como ficou, e perguntar outra vez.
    if (error instanceof PriceChangedError) return resume(turn, error.publicMessage);
    if (!(error instanceof SlotUnavailableError)) return menu(error.publicMessage);
    const taken = "Esse horário acabou de ser ocupado.";
    return pending.kind === "offer"
      ? resume(
          { ...turn, pending: undefined },
          turn.preference === "stop" ? taken : `${taken} Você continua na lista de espera.`,
        )
      : introduce(taken, await advance(desk, plan));
  }
}

/** "Sim" ou "não" sem pergunta no ar: ou responde a um aviso da equipe, ou não pede resposta. */
async function answerUnasked(turn: Turn, said: string): Promise<Outcome | null> {
  const { desk, pending, plan, options, lastRead } = turn;
  const answer = pending ? null : answerTo(turn, "attendance");
  if (!answer) return null;
  const { tenantId, customer, now } = desk;
  const notice = await readAnswered(turn);
  // O aviso de cancelamento convida a marcar outro.
  if (notice?.change === "cancelled") {
    if (answer === "yes") return act(turn, { kind: "plan", plan: plan ?? { goal: "book" } });
    return isNoThanks(said) ? SILENCE : resume(turn, "Tudo bem.");
  }
  if (!notice && (plan || options)) {
    // "Não, obrigado" encerra o que estava pela metade.
    return isNoThanks(said) ? { text: "Tudo bem. Quando quiser, é só escrever.", next: {} } : null;
  }
  // Um segundo "sim", ou um "não, obrigado" com tudo já resolvido.
  if (lastRead && (answer === "yes" || (!notice && isNoThanks(said)))) return SILENCE;
  if (answer === "yes") return null;
  const upcoming = await listUpcomingAppointments(tenantId, customer.id, now);
  return upcoming.length > 0 ? offerChange() : menu(HOW);
}

const introduce = (intro: string, reply: Reply): Reply => ({
  ...reply,
  text: `${intro}\n\n${reply.text}`,
});

/** A resposta dela muda a agenda ou a espera, e o que contar a ela entra na mesma transação. */
async function settle<Asked extends Pending>(
  turn: Turn,
  pending: Asked,
  change: (desk: Desk, pending: Asked, tell: Tell) => Promise<void>,
  save: Save,
): Promise<Outcome> {
  const { desk } = turn;
  // Um aviso pode ter deixado outro para trás, ou interrompido o que a pessoa fazia.
  const open = isNotice(pending) ? await reopen(turn, await findOpenNotice(desk, pending)) : null;
  await change(desk, pending, (db, news) =>
    save(db, open ? introduce(news, open) : { text: news, next: {} }),
  );
  return { text: null, isSaved: true };
}

/** O "não" a uma vaga. PARAR já a recusa e tira da espera: não sobra o que dizer. */
const pass = async (turn: Turn, offer: Offered, save: Save): Promise<Outcome> =>
  turn.preference === "stop" ? SILENCE : settle(turn, offer, passOffer, save);

const pendingNotice = ({ pending }: Turn): Notice | null =>
  pending && isNotice(pending) ? pending : null;

/** O que estava em aberto, perguntado de novo: antes o aviso, depois o que ela vinha fazendo. */
async function reopen(turn: Turn, notice = pendingNotice(turn)): Promise<Reply | null> {
  const { desk, plan } = turn;
  const again = notice && (await askAgain(desk, notice));
  if (again) return { ...again, next: { ...again.next, plan } };
  return plan ? advance(desk, plan) : null;
}

const resume = async (turn: Turn, intro: string): Promise<Reply> =>
  introduce(intro, (await reopen(turn)) ?? menu(HOW));

/** O que o negócio deixou o robô resolver sem chamar ninguém. */
const isAutomated = ({ settings }: Turn, category: ConversationCategory): boolean =>
  settings.automatedCategories.includes(category);

const miss = async (turn: Turn, intro?: string, insight?: Partial<Handoff>): Promise<Outcome> =>
  missWith(turn, await resume(turn, intro ?? messageOf(turn, "fallbackMessage")), insight);

/** Não entendemos, mas ainda há isto a dizer. Na segunda vez seguida, é com gente. */
const missWith = (turn: Turn, outcome: Outcome, insight?: Partial<Handoff>): Outcome =>
  turn.conversation.consecutiveMisses + 1 >= MAX_MISSES
    ? handOff(turn, { ...insight, reason: "not_understood" })
    : { ...outcome, missed: true };

const handOff = (turn: Turn, handoff: Handoff): Outcome => ({
  text: [
    messageOf(turn, "handoffMessage"),
    // Quem passou do limite também não teria resposta ao MENU.
    !isOverLimit(turn) && "Para voltar ao atendimento automático, responda MENU.",
  ]
    .filter(Boolean)
    .join("\n\n"),
  next: {},
  handoff,
});

/** Antes do resto, o que ela perguntou sobre o negócio. */
const withFacts = (facts: readonly Fact[], outcome: Outcome): Outcome =>
  facts.length === 0
    ? outcome
    : { ...outcome, text: [tell(facts), outcome.text].filter(Boolean).join("\n\n") };

/** O que cada linha diz sem precisar da IA. */
function readLines({ spoken, facts, ...turn }: Turn) {
  let setting: Setting = turn;
  const meanings: Meaning[] = [];
  const asked: Fact[] = [];
  /** As que dizem mais do que se reconhece. */
  const unclear: string[] = [];
  // "2", escrito antes de a última lista chegar, é da anterior, que já foi respondida.
  const readable = spoken.filter((line) => line.sawQuestion || readNumber(line.text) === null);
  for (const { text } of readable) {
    const meaning = readLine(setting, text);
    const cited = meaning ? [] : readFacts(facts, text);
    if (meaning) meanings.push(meaning);
    if (meaning?.kind === "plan") setting = { ...setting, plan: meaning.plan };
    if (!meaning && cited.length === 0) unclear.push(text);
    asked.push(...cited);
  }
  return { meanings, asked, unclear, isLost: readable.length === 0 };
}

/** O que ela quer: pelas palavras-chave e, se elas não bastarem, pela IA. */
async function followMessage(
  turn: Turn,
  said: string,
  interpret: Interpret | null,
): Promise<Outcome> {
  const { meanings, asked, unclear, isLost } = readLines(turn);
  if (isLost) return resume(turn, TO_BE_SURE);
  const wantsPerson = meanings.find(({ kind }) => kind === "human");
  if (wantsPerson) return act(turn, wantsPerson);
  const asksTeam = asked.length > 0 || unclear.some((line) => asksBeside(turn.facts, line));
  if (asksTeam && !isAutomated(turn, "suporte")) {
    return handOff(turn, { category: "suporte", reason: "not_automated" });
  }
  const known = meanings.at(-1) ?? null;
  if (unclear.length > 0) return interpretMessage(turn, said, known, interpret);
  return serve(turn, known, asked);
}

/** Ela disse mais do que as palavras-chave reconhecem. `known` é o que deu para reconhecer. */
async function interpretMessage(
  turn: Turn,
  said: string,
  known: Meaning | null,
  interpret: Interpret | null,
): Promise<Outcome> {
  const { desk, conversation, settings, last } = turn;
  const facts = isAutomated(turn, "suporte") ? findFacts(turn.facts, said) : [];
  const answer = facts.length > 0 ? tell(facts) : undefined;
  const topic = guessTopic(said);

  const asked =
    interpret && settings.enabled
      ? await interpret({
          tenantId: desk.tenantId,
          conversationId: conversation.id,
          messageId: last.id,
          context: await describeForAi(turn),
          now: desk.now,
        })
      : { kind: "unavailable" as const };
  switch (asked.kind) {
    case "invalid":
      return handOff(turn, { reason: "invalid_output" });
    case "unavailable": {
      const guess = known ?? (topic && meaningOf(topic, turn.plan));
      return guess ? serve(turn, guess, facts) : miss(turn, answer);
    }
    case "understood": {
      const { category, priority, draft_reply: draft } = asked.interpretation;
      const insight = { category, priority, draft };
      const verdict = judge(asked.interpretation, settings, { ...turn, said });
      if (verdict.kind === "human") return handOff(turn, { ...insight, reason: verdict.reason });
      // Conta o que sabe, e conta como não entendido: se não era isso e ela insistir, é com gente.
      if (verdict.kind === "unsure") return miss(turn, answer, insight);
      const isAboutHours = verdict.meaning.kind === "info" && topic === "info";
      if (isAboutHours || verdict.meaning.kind !== "info") {
        return serve(turn, verdict.meaning, facts, insight);
      }
      // É dúvida sobre o negócio: o que a equipe escreveu ou, sem nada escrito, o horário.
      if (facts.length > 0) return serve(turn, null, facts, insight);
      return miss(turn, await hoursOf(turn), insight);
    }
  }
}

/** Faz o que ela quer, se quer algo mais que a resposta às dúvidas sobre o negócio. */
async function serve(
  turn: Turn,
  meaning: Meaning | null,
  facts: readonly Fact[],
  insight?: Partial<Handoff>,
): Promise<Outcome> {
  const outcome: Outcome = meaning
    ? withFacts(facts, await act(turn, meaning, insight))
    : await resume(turn, tell(facts));
  const onlyInforms = !meaning || meaning.kind === "prices" || meaning.kind === "info";
  // Ouvir de novo o que acabou de ler não ajuda: não era isso que ela perguntou.
  const isRepeated = onlyInforms && !!outcome.text && turn.justRead.includes(outcome.text);
  return isRepeated && !outcome.handoff ? missWith(turn, outcome, insight) : outcome;
}

/** O horário de funcionamento, se é o robô quem fala dele. */
const hoursOf = async (turn: Turn): Promise<string | undefined> =>
  isAutomated(turn, "agendamento") ? describeHours(turn.desk) : undefined;

async function act(turn: Turn, meaning: Meaning, insight?: Partial<Handoff>): Promise<Outcome> {
  const { desk } = turn;
  const category = categoryOf(meaning);
  if (category && !isAutomated(turn, category)) {
    return handOff(turn, { ...insight, category, reason: "not_automated" });
  }
  switch (meaning.kind) {
    case "human":
      return handOff(turn, { ...insight, reason: "requested" });
    case "menu":
      return menu(HOW);
    case "prices":
      return resume(turn, describePrices(desk));
    case "info":
      return resume(turn, await describeHours(desk));
    case "attendance":
      return askAttendance(turn);
    case "plan":
      return advance(desk, meaning.plan);
  }
}

/** Ela diz que vem. Quem confirma é o "sim" dela à pergunta com o horário. */
async function askAttendance({ desk, plan }: Turn): Promise<Reply> {
  const { tenantId, customer, now } = desk;
  const [next] = await listUpcomingAppointments(tenantId, customer.id, now);
  const reply =
    next &&
    (await askAgain(desk, {
      kind: "attendance",
      appointmentId: next.id,
      expiresAt: next.startsAt,
    }));
  return reply
    ? { ...reply, next: { ...reply.next, plan } }
    : menu("Você não tem horário marcado por aqui.");
}
