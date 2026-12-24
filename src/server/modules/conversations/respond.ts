import { isDeepStrictEqual } from "node:util";
import type { Interpret } from "@/server/modules/ai/interpreter";
import { optIn, optOut } from "@/server/modules/customers/opt-out";
import { listUpcomingAppointments } from "@/server/modules/scheduling/appointments";
import { PriceChangedError, SlotUnavailableError } from "@/server/modules/scheduling/errors";
import { describeHours, describePrices } from "./about";
import { describeForAi } from "./ai-context";
import { askAgain, carryOut, isNotice, turnDown } from "./answers";
import { advance, isRefusal, menu, type Reply } from "./flow";
import type { Handoff } from "./handoff";
import {
  guessTopic,
  isCommand,
  isMenuWord,
  readAnswer,
  readCourtesy,
  readSensitive,
} from "./keywords";
import type { Line, Turn } from "./open-turn";
import type { Pending } from "./state";
import { categoryOf, judge, meaningOf, readLine, type Meaning, type Setting } from "./understand";

/** Duas mensagens seguidas sem entender: daí em diante é melhor uma pessoa. */
const MAX_MISSES = 2;
/** Dois robôs respondendo um ao outro não param nunca. Uma pessoa não chega perto disto. */
const MAX_REPLIES_PER_HOUR = 30;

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
  /** A agenda já mudou: contar ao cliente não pode ficar para trás. */
  isDone?: boolean;
}

const SILENCE: Outcome = { text: null };
const HOW = "Como posso ajudar?";

/** Decide a resposta. Fora o PARAR e o "sim" ou "não" a uma pergunta, só lê o banco. */
export async function respond(turn: Turn, interpret: Interpret | null): Promise<Outcome> {
  const { settings, conversation, lines, spoken, lastRead } = turn;
  if (settings.tenant.status !== "active" || conversation.status === "closed") return SILENCE;

  const isPreference = ({ text }: Line) => isCommand("stop", text) || isCommand("resume", text);
  const preference = lines.findLast(isPreference);
  const rest = {
    ...turn,
    lines: lines.filter((line) => !isPreference(line)),
    spoken: spoken.filter((line) => !isPreference(line)),
  };
  const saidOnlyThat = preference !== undefined && rest.lines.length === 0;
  const outcome = saidOnlyThat ? SILENCE : await converse(rest, interpret);

  const isFirstContact = lastRead === null && conversation.status === "automated";
  const parts = [
    preference && (await setPreference(turn, preference.text)),
    outcome.text !== null && (outcome.greets || isFirstContact) && greetingOf(turn),
    outcome.text,
  ].filter(Boolean);
  return { ...outcome, text: parts.length > 0 ? parts.join("\n\n") : null };
}

const greetingOf = ({ settings, catalog }: Turn): string =>
  settings.greetingMessage ??
  `Olá! Aqui é o atendimento automático de ${catalog.business.name}. Meu nome é ${settings.assistantName}.`;

async function setPreference({ desk }: Turn, command: string): Promise<string> {
  const { tenantId, customer, now } = desk;
  if (isCommand("resume", command)) {
    await optIn(tenantId, customer.id);
    return "Pronto: você voltou a receber lembretes e avisos.";
  }
  const { leftWaitlist } = await optOut(tenantId, customer.id, now);
  const waitlist = leftWaitlist ? " Por isso, também saiu da lista de espera." : "";
  return `Pronto: você não vai mais receber lembretes nem avisos de vaga.${waitlist} Para voltar a receber, responda RECEBER.`;
}

async function converse(turn: Turn, interpret: Interpret | null): Promise<Outcome> {
  const { conversation, lines, spoken, recentReplies, state, lastRead } = turn;
  if (conversation.status !== "automated") return standBy(turn);
  if (recentReplies >= MAX_REPLIES_PER_HOUR) return handOff(turn, { reason: "too_many_replies" });
  if (lines.length === 0) {
    return miss(turn, "Por enquanto só consigo ler texto. Pode escrever, por favor?");
  }

  const said = lines.map(({ text }) => text).join("\n");
  const category = readSensitive(said);
  if (category) return handOff(turn, { reason: "sensitive", category, priority: "alta" });
  if (spoken.length === 0) return returnCourtesy(turn);
  // Um segundo "sim", ou um "não, obrigado" com tudo já resolvido: ninguém perguntou nada.
  const isSettled = lastRead !== null && isDeepStrictEqual(state, {});
  if (isSettled && answerTo(turn, "attendance")) return SILENCE;
  return (await answerQuestion(turn)) ?? (await followMessage(turn, said, interpret));
}

/** Com a equipe cuidando, o robô só faz o que uma palavra resolve. */
async function standBy(turn: Turn): Promise<Outcome> {
  const { conversation, lines, pending, desk } = turn;
  if (conversation.status === "waiting_human" && lines.some(({ text }) => isMenuWord(text))) {
    return { ...menu(HOW), returnsToBot: true };
  }
  // O lembrete e a vaga saem mesmo com a equipe na conversa, e pedem SIM ou NÃO.
  if (!pending || !isNotice(pending) || !hasJustRead(turn, pending)) return SILENCE;
  const answer = answerTo(turn, pending.kind);
  // Quem não vem precisa remarcar ou cancelar, e isso já é conversa.
  if (!answer || (answer === "no" && pending.kind === "attendance")) return SILENCE;
  try {
    const text =
      answer === "yes" ? await carryOut(desk, pending) : (await turnDown(desk, pending)).text;
    return { text, next: {}, isDone: true };
  } catch (error) {
    if (isRefusal(error)) return { text: error.publicMessage, next: {} };
    throw error;
  }
}

/** Quem agradece não espera resposta, a não ser que tenha ficado uma pergunta no ar. */
async function returnCourtesy(turn: Turn): Promise<Outcome> {
  const isGreeting = turn.lines.some(({ text }) => readCourtesy(text) === "greeting");
  if (!isGreeting && !turn.pending) return SILENCE;
  const open = await reopen(turn);
  if (isGreeting) return open ? introduce("Olá!", open) : { ...menu(HOW), greets: true };
  // "Ok" não confirma nada, e quem escreveu isso pode achar que sim.
  return open ? introduce("Ainda falta a sua confirmação.", open) : SILENCE;
}

/** Só é resposta se tudo o que a pessoa escreveu diz a mesma coisa. */
function answerTo({ spoken }: Turn, kind: Pending["kind"]): "yes" | "no" | null {
  const [first = null, ...others] = new Set(spoken.map(({ text }) => readAnswer(text, kind)));
  return others.length === 0 ? first : null;
}

/** A pergunta já tinha chegado quando ela escreveu, e nada mais novo chegou depois dela. */
const hasJustRead = ({ lastRead, spoken }: Turn, { messageId }: Pending): boolean =>
  lastRead?.id === messageId &&
  spoken.every(({ writtenAt }) => lastRead.sentAt !== null && lastRead.sentAt < writtenAt);

/** O "sim" ou o "não" a uma pergunta. Nulo se não foi isso que a pessoa escreveu. */
async function answerQuestion(turn: Turn): Promise<Outcome | null> {
  const { desk, state, writtenAt } = turn;
  // Também a pergunta que já venceu: quem responde tarde precisa saber que nada foi feito.
  const { pending, plan = { goal: "book" } } = state;
  const answer = pending && answerTo(turn, pending.kind);
  if (!answer) return null;
  // O prazo de um aviso quem confere é a agenda: ela sabe explicar o que houve.
  const isOnTime = isNotice(pending) || writtenAt < pending.expiresAt;
  const isValid = hasJustRead(turn, pending) && isOnTime;
  try {
    if (answer === "no" && (isValid || !isNotice(pending))) {
      const reply = await turnDown(desk, pending, plan);
      return pending.kind === "offer" ? await goOn(turn, reply.text) : reply;
    }
    if (isValid) return await goOn(turn, await carryOut(desk, pending));
    if (isNotice(pending)) {
      return turn.pending ? await resume(turn, "Só para eu não errar:") : null;
    }
    return introduce("Nada mudou ainda. Confira e responda de novo:", await advance(desk, plan));
  } catch (error) {
    if (!isRefusal(error)) throw error;
    // O que ela confirmou deixou de valer: mostrar como ficou, e perguntar outra vez.
    if (error instanceof PriceChangedError) return resume(turn, error.publicMessage);
    if (!(error instanceof SlotUnavailableError)) return menu(error.publicMessage);
    const taken = "Esse horário acabou de ser ocupado.";
    return pending.kind === "offer"
      ? resume({ ...turn, pending: undefined }, `${taken} Você continua na lista de espera.`)
      : introduce(taken, await advance(desk, plan));
  }
}

const introduce = (intro: string, reply: Reply): Reply => ({
  ...reply,
  text: `${intro}\n\n${reply.text}`,
});

/** Feito. Se um aviso tinha interrompido o que a pessoa fazia, volta àquilo. */
async function goOn({ desk, state, plan }: Turn, text: string): Promise<Outcome> {
  const wasInterrupted = state.pending && isNotice(state.pending) && plan;
  const reply = wasInterrupted ? introduce(text, await advance(desk, plan)) : { text, next: {} };
  return { ...reply, isDone: true };
}

/** O que estava em aberto, perguntado de novo. Nulo se não havia nada. */
async function reopen({ desk, pending, plan }: Turn): Promise<Reply | null> {
  const again = pending && isNotice(pending) ? await askAgain(desk, pending) : null;
  if (again) return { ...again, next: { ...again.next, plan } };
  return plan ? advance(desk, plan) : null;
}

const resume = async (turn: Turn, intro: string): Promise<Reply> =>
  introduce(intro, (await reopen(turn)) ?? menu(HOW));

async function miss(turn: Turn, intro?: string, insight?: Partial<Handoff>): Promise<Outcome> {
  const { conversation, settings } = turn;
  if (conversation.consecutiveMisses + 1 >= MAX_MISSES) {
    return handOff(turn, { ...insight, reason: "not_understood" });
  }
  const sorry = intro ?? settings.fallbackMessage ?? "Desculpe, não entendi.";
  return { ...(await resume(turn, sorry)), missed: true };
}

const handOff = ({ settings }: Turn, handoff: Handoff): Outcome => ({
  text: `${settings.handoffMessage ?? "Vou chamar alguém da equipe para continuar por aqui."}\n\nPara voltar ao atendimento automático, responda MENU.`,
  next: {},
  handoff,
});

/** O que ela quer: pelas palavras-chave e, se elas não bastarem, pela IA. */
async function followMessage(
  turn: Turn,
  said: string,
  interpret: Interpret | null,
): Promise<Outcome> {
  const { desk, conversation, settings, last, spoken } = turn;
  let setting: Setting = turn;
  const meanings = spoken.map(({ text }) => {
    const meaning = readLine(setting, text);
    if (meaning?.kind === "plan") setting = { ...setting, plan: meaning.plan };
    return meaning;
  });
  const wantsPerson = meanings.find((meaning) => meaning?.kind === "human");
  if (wantsPerson) return act(turn, wantsPerson);
  const known = meanings.findLast((meaning) => meaning !== null);
  if (known && !meanings.includes(null)) return act(turn, known);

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
      const topic = guessTopic(said);
      const guess = known ?? (topic && meaningOf(topic, turn.plan));
      return guess ? act(turn, guess) : miss(turn);
    }
    case "understood": {
      const { category, priority, draft_reply: draft } = asked.interpretation;
      const insight = { category, priority, draft };
      const verdict = judge(asked.interpretation, settings, turn);
      if (verdict.kind === "human") return handOff(turn, { ...insight, reason: verdict.reason });
      if (verdict.kind === "unsure") return miss(turn, undefined, insight);
      // Pode ter sido sobre o endereço ou outra coisa que não sabemos. Se insistir, é com gente.
      if (verdict.meaning.kind === "info") return miss(turn, await describeHours(desk), insight);
      return act(turn, verdict.meaning, insight);
    }
  }
}

async function act(turn: Turn, meaning: Meaning, insight?: Partial<Handoff>): Promise<Outcome> {
  const { desk, settings } = turn;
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
    case "plan": {
      const category = categoryOf(meaning.plan);
      return settings.automatedCategories.includes(category)
        ? advance(desk, meaning.plan)
        : handOff(turn, { ...insight, category, reason: "not_automated" });
    }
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
