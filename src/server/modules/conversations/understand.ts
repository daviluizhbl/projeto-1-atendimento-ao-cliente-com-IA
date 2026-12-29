import { parseMinute } from "@/lib/parse";
import { findByName, readName } from "@/lib/plain-text";
import {
  findWhen,
  readBareDay,
  readBareHour,
  readWhen,
  type Clues,
  type OpenSpan,
} from "@/lib/when";
import type { ConversationCategory } from "@/generated/prisma/enums";
import type { Interpretation } from "@/server/modules/ai/output";
import type { PublicCatalog } from "@/server/modules/catalog/public-catalog";
import { isAnyone, isCommand, readNumber, readRethink, readTopic, type Topic } from "./keywords";
import type { ReadNotice } from "./notices";
import type { Goal, Option, Plan } from "./state";

/** O que o cliente quer agora, venha de palavra-chave, de número de lista ou da IA. */
export type Meaning =
  | { kind: "plan"; plan: Plan }
  /** Diz que vem a um horário marcado. Ainda vai ser perguntado: só o "sim" confirma. */
  | { kind: "attendance" }
  | { kind: "prices" }
  | { kind: "info" }
  | { kind: "menu" }
  | { kind: "human" };

export interface Setting {
  catalog: PublicCatalog;
  /** Quando o negócio atende: "às 7", onde se abre às 9, é da noite. */
  openHours: readonly OpenSpan[];
  /** O dia em que ele escreveu, no fuso do negócio: "amanhã" conta daqui. */
  today: string;
  /** O que ele já vinha fazendo e a última lista que recebeu. */
  plan?: Plan;
  options?: Option[];
  /** O aviso que ele tinha acabado de ler, se foi um. */
  notice?: ReadNotice | null;
  /** Tudo o que ele escreveu, para conferir a hora que a IA leu. */
  said?: string;
}

/** Uma linha entendida por inteiro, sem IA. Nulo se ela diz mais do que se reconhece. */
export function readLine(setting: Setting, line: string): Meaning | null {
  const { options, plan } = setting;
  if (isCommand("menu", line)) return { kind: "menu" };
  if (isCommand("human", line)) return { kind: "human" };

  const chosen = options?.[(readNumber(line) ?? 0) - 1];
  if (chosen) return chosen.goal === "human" ? { kind: "human" } : { kind: "plan", plan: chosen };

  const refined = plan ? refine(setting, plan, line) : answerNotice(setting, line);
  if (refined) return { kind: "plan", plan: refined };
  const topic = readTopic(line);
  return topic && meaningOf(topic, setting);
}

export const meaningOf = (topic: Topic, setting: Setting): Meaning =>
  topic === "prices" || topic === "info"
    ? { kind: topic }
    : { kind: "plan", plan: continueOrRestart(topic, setting) };

/** Quem muda de assunto começa do zero: o dia de um horário não vale para o outro. */
const continueOrRestart = (goal: Goal, { plan, notice }: Setting): Plan =>
  plan?.goal === goal ? plan : { goal: goalAfter(notice, goal) };

/** Do que a equipe cancelou não sobrou o que mudar: remarcar é marcar outro. */
const goalAfter = (notice: Setting["notice"], goal: Goal): Goal =>
  goal === "reschedule" && notice?.change === "cancelled" && !notice.isSettled ? "book" : goal;

/** Responde a um aviso da equipe: "outro dia" ou, depois de um cancelamento, "sexta às 14h". */
function answerNotice(setting: Setting, line: string): Plan | null {
  const { notice } = setting;
  if (!notice?.change) return null;
  const plan: Plan = { goal: goalAfter(notice, "reschedule") };
  return readRethink(line) ? plan : refine(setting, plan, line);
}

/** O que se sabe para entender uma hora escrita: "às 7" e "1h30" não dizem a metade do dia. */
const cluesOf = ({ openHours, options = [] }: Setting, date: string | undefined): Clues => ({
  openHours,
  date,
  offered: options.flatMap((option) => (option.goal !== "human" && option.time) || []),
});

/** O que a linha acrescenta ao plano: um dia, uma hora, um serviço, um profissional. */
function refine(setting: Setting, plan: Plan, line: string): Plan | null {
  // Com a lista de agendamentos na tela, "quinta" é qual deles, e não o dia novo.
  if (plan.goal !== "book" && !(plan.goal === "reschedule" && plan.appointmentId)) return null;

  const { catalog, today } = setting;
  const clues = cluesOf(setting, plan.date);
  const rethought = plan.date ? readRethink(line) : null;
  if (rethought === "date") return { ...plan, date: undefined, time: undefined };
  // Com os horários do dia na tela, "outro horário" não diz nada de novo.
  if (rethought === "time" && clues.offered?.length === 0) return { ...plan, time: undefined };
  const when = readWhen(line, today, clues);
  if (when) return { ...plan, ...when };
  if (!plan.date) {
    const date = readBareDay(line, today);
    if (date) return { ...plan, date };
  } else if (!plan.time) {
    const time = readBareHour(line, clues);
    if (time) return { ...plan, time };
  }

  // "Corte amanhã às 15h" diz tudo de uma vez.
  const { rest, ...cited } = findWhen(line, today, clues);
  const service = plan.goal === "book" && readName(catalog.services, rest);
  if (service) return { ...plan, ...cited, serviceId: service.id };
  if (plan.serviceId && plan.professionalId === undefined && isAnyone(rest)) {
    return { ...plan, ...cited, professionalId: null };
  }
  const professional = readName(teamOf(catalog, plan), rest);
  return professional && { ...plan, ...cited, professionalId: professional.id };
}

/** Quem faz o serviço escolhido ou, sem um, a equipe toda. */
function teamOf({ services }: PublicCatalog, { serviceId }: Plan) {
  const chosen = services.filter(({ id }) => !serviceId || id === serviceId);
  const team = chosen.flatMap(({ professionals }) => professionals);
  return [...new Map(team.map((professional) => [professional.id, professional])).values()];
}

export interface Limits {
  executeConfidence: number;
  clarifyConfidence: number;
  automatedCategories: ConversationCategory[];
}

export type Verdict =
  | { kind: "clear"; meaning: Meaning }
  /** Não dá para ter certeza: perguntar de novo, sem mudar nada. */
  | { kind: "unsure" }
  /** É assunto de gente, por mais certa que a IA esteja. */
  | { kind: "human"; reason: "sensitive" | "requested" | "not_automated" | "low_confidence" };

const PEOPLE_ONLY: Interpretation["intent"][] = ["complaint", "billing"];

/** O que fazer com o que a IA entendeu. Ela sugere, e quem decide são estas regras. */
export function judge(
  { intent, category, confidence, needs_human: needsHuman, entities }: Interpretation,
  { executeConfidence, clarifyConfidence, automatedCategories }: Limits,
  setting: Setting,
): Verdict {
  if (intent === "human_handoff") return { kind: "human", reason: "requested" };
  if (needsHuman || PEOPLE_ONLY.includes(intent)) return { kind: "human", reason: "sensitive" };
  if (!automatedCategories.includes(category)) return { kind: "human", reason: "not_automated" };
  if (confidence < clarifyConfidence) return { kind: "human", reason: "low_confidence" };
  if (confidence < executeConfidence) return { kind: "unsure" };

  const plan = (goal: Goal): Verdict => ({
    kind: "clear",
    meaning: { kind: "plan", plan: planFrom(setting, goal, entities) },
  });
  switch (intent) {
    case "book":
    case "ask_availability":
      return plan("book");
    case "reschedule":
    case "cancel":
      return plan(intent);
    case "confirm_attendance":
      return { kind: "clear", meaning: { kind: "attendance" } };
    case "ask_price":
      return { kind: "clear", meaning: { kind: "prices" } };
    case "ask_info":
      return { kind: "clear", meaning: { kind: "info" } };
    // As duas primeiras já foram para a equipe, lá em cima.
    case "complaint":
    case "billing":
    case "other":
      return { kind: "unsure" };
  }
}

const HALF_DAY_MINUTES = 12 * 60;
const onClockFace = (time: string): number => (parseMinute(time) ?? 0) % HALF_DAY_MINUTES;

/**
 * A hora que a IA leu, na metade do dia que serve. Ela não sabe quando o negócio atende, e "às 7"
 * pode ter virado 07:00 onde só se abre às 9.
 */
function settleTime(setting: Setting, time: string, date: string | undefined): string {
  const clues = { ...cluesOf(setting, date), guess: time };
  const { time: read } = findWhen(setting.said ?? "", setting.today, clues);
  return read && onClockFace(read) === onClockFace(time) ? read : time;
}

/** Nome que a IA citou só vale se existir no cadastro. O que não existe é perguntado. */
function planFrom(
  setting: Setting,
  goal: Goal,
  { service_name, professional_name, date, time }: Interpretation["entities"],
): Plan {
  const { catalog } = setting;
  const plan: Plan = {
    ...continueOrRestart(goal, setting),
    ...(service_name && { serviceId: findByName(catalog.services, service_name)?.id }),
  };
  return {
    ...plan,
    ...(professional_name && {
      professionalId: isAnyone(professional_name)
        ? null
        : findByName(teamOf(catalog, plan), professional_name)?.id,
    }),
    ...(date && { date }),
    ...(time && { time: settleTime(setting, time, date ?? plan.date) }),
  };
}

/**
 * O assunto de cada pedido, para o negócio poder deixar algum só com a equipe. Nulo no que
 * sempre pode: o menu, uma pessoa, e dizer que vem, que ainda vai ser perguntado.
 */
export function categoryOf(meaning: Meaning): ConversationCategory | null {
  switch (meaning.kind) {
    case "plan":
      return meaning.plan.goal === "cancel" ? "cancelamentos" : "agendamento";
    case "prices":
    case "info":
      return "agendamento";
    case "attendance":
    case "menu":
    case "human":
      return null;
  }
}
