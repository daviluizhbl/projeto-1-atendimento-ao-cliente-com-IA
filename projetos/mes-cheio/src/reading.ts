// Lê o que o robô escreve, como faria quem está com o celular na mão. Nada aqui vem do código dele:
// se um texto mudar, ou se o robô disser algo que ninguém esperava, a leitura diz que não entendeu.

import { daysBetween, instantOf, localOf } from "./local.ts";

/** Um horário como se conta a alguém. */
export interface Visit {
  service: string;
  professional: string;
  at: number;
}

export interface Choice<Value> {
  number: number;
  label: string;
  value: Value;
}

export type Change =
  | { kind: "book"; visit: Visit; cents: number }
  | { kind: "reschedule"; from: Visit; to: Omit<Visit, "service"> }
  | { kind: "cancel"; visit: Visit };

/** Um parágrafo do robô, com a lista que vier junto dele. */
export type Saying = Said & {
  /** Quando a mensagem saiu, se importa: ela pode ser lida horas depois. */
  sentAt?: number;
};

type Said =
  | { kind: "greeting"; business: string; assistant: string }
  /** Uma lista de caminhos: o menu, ou o que fazer depois de um "não". */
  | { kind: "paths"; intro: string; choices: Choice<Path>[] }
  | { kind: "services"; choices: Choice<{ name: string; cents: number; minutes: number }>[] }
  | { kind: "professionals"; choices: Choice<string | null>[] }
  /** `fullDate`: o dia que a pessoa queria e não tem vaga. */
  | { kind: "days"; choices: Choice<string>[]; fullDate: string | null }
  | { kind: "times"; date: string; choices: Choice<number>[] }
  | { kind: "nearest"; wanted: number; choices: Choice<number>[] }
  | { kind: "nothing"; fullDate: string | null }
  | { kind: "which"; doing: "cancel" | "reschedule"; choices: Choice<Visit>[] }
  | { kind: "summary"; change: Change }
  | { kind: "booked"; visit: Visit; cents: number }
  | { kind: "rescheduled"; to: Visit }
  | { kind: "cancelled"; visit: Visit }
  | { kind: "attending"; visit: Visit }
  /** "Podemos contar com você?", na conversa ou no lembrete. */
  | { kind: "attendance"; visit: Visit }
  | { kind: "offer"; visit: Visit; cents: number; until: number }
  | { kind: "won"; visit: Visit; cents: number }
  | { kind: "reminder"; visit: Visit }
  | { kind: "notice"; change: "booked" | "rescheduled" | "cancelled"; visit: Visit }
  | { kind: "handoff" }
  | { kind: "misunderstood" }
  | { kind: "unreadable" }
  | { kind: "kept" }
  /** Entendeu que a pessoa não quer mais nada. */
  | { kind: "goodbye" }
  | { kind: "still_waiting" }
  | { kind: "stopped" }
  | { kind: "resumed" }
  /** Respondeu a uma dúvida sobre o negócio. */
  | { kind: "answer"; about: Subject; text: string }
  /** Uma frase que só prepara a seguinte, ou uma recusa que se explica. */
  | { kind: "remark"; text: string }
  | { kind: "unknown"; text: string };

export type Subject = "price" | "hours" | "address" | "payment";

export type Path = "book" | "reschedule" | "cancel" | "human" | "same_day" | "other_day";

const PATHS: Record<string, Path> = {
  Agendar: "book",
  Remarcar: "reschedule",
  Cancelar: "cancel",
  "Falar com atendente": "human",
  "Outro horário no mesmo dia": "same_day",
  "Outro dia": "other_day",
};

const DAY =
  "(?:segunda-feira|terça-feira|quarta-feira|quinta-feira|sexta-feira|sábado|domingo), \\d\\d/\\d\\d";
const DAY_AND_TIME = `${DAY}, às \\d\\d:\\d\\d`;
const VISIT = `(.+) com (.+), (${DAY_AND_TIME})`;
const PRICE = "(R\\$ [\\d.]+,\\d\\d)";
const YES_OR_NO = "Responda SIM ou NÃO\\.";
const STOP = "Para não receber lembretes, responda PARAR\\.";

export const centsOf = (price: string): number => Number(price.replace(/\D/g, ""));

/** Lê uma mensagem inteira. `now` dá o ano que o robô não escreve. */
export function read(text: string, now: number): Saying[] {
  const paragraphs = text.split("\n\n");
  const sayings: Saying[] = [];
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index] ?? "";
    const list = paragraphs[index + 1] ?? "";
    const labels = labelsOf(list);
    if (labels.length === 0) {
      sayings.push(...readAlone(paragraph, now));
      continue;
    }
    sayings.push(readList(paragraph, labels, now));
    index += 1;
    // A dica de que dá para escrever em vez de escolher.
    if (/^(?:Ou escreva outro|Há mais opções:)/.test(paragraphs[index + 1] ?? "")) index += 1;
  }
  return sayings;
}

/** "1. Agendar\n2. Remarcar". Vazio se alguma linha não é um item. */
function labelsOf(paragraph: string): string[] {
  const lines = paragraph.split("\n").map((line, index) => {
    const [, number, label] = /^(\d+)\. (.+)$/.exec(line) ?? [];
    return Number(number) === index + 1 ? label : undefined;
  });
  return lines.every((label) => label !== undefined) ? lines : [];
}

const choicesOf = <Value>(labels: string[], read: (label: string) => Value): Choice<Value>[] =>
  labels.map((label, index) => ({ number: index + 1, label, value: read(label) }));

function readList(question: string, labels: string[], now: number): Saying {
  const asVisit = (label: string): Visit => {
    const visit = match(`^${VISIT}$`, label);
    return visit ? visitFrom(visit, now) : { service: label, professional: "?", at: NaN };
  };
  if (question === "Qual serviço você quer?") {
    return {
      kind: "services",
      choices: choicesOf(labels, (label) => {
        const [name = label, price = "", minutes = ""] =
          match(`^(.+): ${PRICE}, (\\d+) min$`, label) ?? [];
        return { name, cents: centsOf(price), minutes: Number(minutes) };
      }),
    };
  }
  if (question === "Com quem você prefere?") {
    const choices = choicesOf(labels, (label) => (label === "Tanto faz" ? null : label));
    return { kind: "professionals", choices };
  }
  const which = match("^Qual você quer (cancelar|remarcar)\\?$", question);
  if (which) {
    const doing = which[0] === "cancelar" ? "cancel" : "reschedule";
    return { kind: "which", doing, choices: choicesOf(labels, asVisit) };
  }
  const times = match(`^Horários livres em (${DAY}):$`, question);
  if (times) {
    const date = dateFrom(times[0] ?? "", now);
    return { kind: "times", date, choices: choicesOf(labels, (time) => instantFrom(date, time)) };
  }
  const nearest = match(
    `^Não há horário livre em (${DAY_AND_TIME})\\. Os mais próximos são:$`,
    question,
  );
  if (nearest) {
    return {
      kind: "nearest",
      wanted: momentFrom(nearest[0] ?? "", now),
      choices: choicesOf(labels, (label) => momentFrom(label, now)),
    };
  }
  const days = match(`^(?:Não há horário livre em (${DAY})\\. )?Para que dia\\?$`, question);
  if (days) {
    return {
      kind: "days",
      choices: choicesOf(labels, (label) => dateFrom(label, now)),
      fullDate: days[0] ? dateFrom(days[0], now) : null,
    };
  }
  if (labels.every((label) => label in PATHS)) {
    return {
      kind: "paths",
      intro: question,
      choices: choicesOf(labels, (label) => PATHS[label] ?? "human"),
    };
  }
  return { kind: "unknown", text: [question, ...labels].join("\n") };
}

type Reader = (groups: string[], now: number) => Saying;

function answerAbout(about: Subject): Reader {
  return ([text = ""]) => ({ kind: "answer", about, text });
}

const ALONE: [pattern: string, read: Reader][] = [
  [
    "Olá! Aqui é o atendimento automático de (.+)\\. Meu nome é (.+)\\.",
    ([business = "", assistant = ""]) => ({ kind: "greeting", business, assistant }),
  ],
  [
    `${VISIT}, ${PRICE}\\.\nPosso marcar\\? ${YES_OR_NO}`,
    (groups, now) => ({
      kind: "summary",
      change: { kind: "book", visit: visitFrom(groups, now), cents: centsOf(groups[3] ?? "") },
    }),
  ],
  [
    `Mudar ${VISIT}\npara (${DAY_AND_TIME}), com (.+)\\?\n${YES_OR_NO}`,
    (groups, now) => ({
      kind: "summary",
      change: {
        kind: "reschedule",
        from: visitFrom(groups, now),
        to: { at: momentFrom(groups[3] ?? "", now), professional: groups[4] ?? "" },
      },
    }),
  ],
  [
    `Cancelar ${VISIT}\\? ${YES_OR_NO}`,
    (groups, now) => ({
      kind: "summary",
      change: { kind: "cancel", visit: visitFrom(groups, now) },
    }),
  ],
  [
    `Marcado: ${VISIT}, ${PRICE}\\. Se precisar mudar, é só escrever por aqui\\.`,
    (groups, now) => ({
      kind: "booked",
      visit: visitFrom(groups, now),
      cents: centsOf(groups[3] ?? ""),
    }),
  ],
  [
    `Remarcado: ${VISIT}\\.`,
    (groups, now) => ({ kind: "rescheduled", to: visitFrom(groups, now) }),
  ],
  [
    `Cancelado: ${VISIT}\\. Quando quiser marcar de novo, é só escrever\\.`,
    (groups, now) => ({ kind: "cancelled", visit: visitFrom(groups, now) }),
  ],
  [
    `Presença confirmada: ${VISIT}\\. Até lá!`,
    (groups, now) => ({ kind: "attending", visit: visitFrom(groups, now) }),
  ],
  [
    `O horário é seu: ${VISIT}, ${PRICE}\\.`,
    (groups, now) => ({
      kind: "won",
      visit: visitFrom(groups, now),
      cents: centsOf(groups[3] ?? ""),
    }),
  ],
  [
    `Podemos contar com você\\? ${VISIT}\\.\n${YES_OR_NO}`,
    (groups, now) => ({ kind: "attendance", visit: visitFrom(groups, now) }),
  ],
  [
    `Olá! Você tem horário em .+?: ${VISIT}\\. Podemos contar com você\\? ${YES_OR_NO} ${STOP}`,
    (groups, now) => ({ kind: "attendance", visit: visitFrom(groups, now) }),
  ],
  [
    `Olá! Lembrete do seu horário em .+?: ${VISIT}\\. ${STOP}`,
    (groups, now) => ({ kind: "reminder", visit: visitFrom(groups, now) }),
  ],
  [
    `Abriu um horário: ${VISIT}, ${PRICE}\\. Quer ficar com ele\\?\nResponda SIM ou NÃO até as (\\d\\d:\\d\\d)\\.`,
    readOffer,
  ],
  [
    `Olá! Abriu um horário em .+?: ${VISIT}, por ${PRICE}\\. Quer ficar com ele\\? Responda SIM ou NÃO até as (\\d\\d:\\d\\d)\\. O horário é de quem confirmar primeiro\\.`,
    readOffer,
  ],
  [
    `Olá! Seu horário em .+? está marcado: ${VISIT}\\. Para remarcar ou cancelar, responda por aqui\\.`,
    (groups, now) => ({ kind: "notice", change: "booked", visit: visitFrom(groups, now) }),
  ],
  [
    `Olá! Seu horário em .+? mudou\\. Agora é ${VISIT}\\. Se não puder, responda por aqui\\.`,
    (groups, now) => ({ kind: "notice", change: "rescheduled", visit: visitFrom(groups, now) }),
  ],
  [
    `Olá! Seu horário em .+? foi cancelado: ${VISIT}\\. Para marcar outro, responda por aqui\\.`,
    (groups, now) => ({ kind: "notice", change: "cancelled", visit: visitFrom(groups, now) }),
  ],
  [
    `(?:Não há horário livre em (${DAY})\\. )?Não encontrei horário nos próximos 14 dias\\. Escreva outro dia, como \\d\\d/\\d\\d, ou responda ATENDENTE para falar com a equipe\\.`,
    ([date], now) => ({ kind: "nothing", fullDate: date ? dateFrom(date, now) : null }),
  ],
  ["Vou chamar alguém da equipe para continuar por aqui\\.", () => ({ kind: "handoff" })],
  ["Desculpe, não entendi\\.", () => ({ kind: "misunderstood" })],
  [
    "Não consigo ler áudio, imagem nem mensagem editada\\. Pode escrever de novo, por favor\\?",
    () => ({ kind: "unreadable" }),
  ],
  ["Tudo bem, seu horário continua marcado\\.", () => ({ kind: "kept" })],
  ["Tudo bem\\. Quando quiser, é só escrever\\.", () => ({ kind: "goodbye" })],
  ["Tudo bem\\. Você continua na lista de espera\\.", () => ({ kind: "still_waiting" })],
  [
    "Pronto: você não vai mais receber lembretes nem avisos de vaga\\..*",
    () => ({ kind: "stopped" }),
  ],
  ["Pronto: você voltou a receber lembretes e avisos\\.", () => ({ kind: "resumed" })],
  ["(Nossos preços:\n[^]+)", answerAbout("price")],
  ["(Nosso horário de atendimento:\n[^]+)", answerAbout("hours")],
  ["(Nosso endereço: .+)", answerAbout("address")],
  ["(Formas de pagamento: .+)", answerAbout("payment")],
];

/** O que só acompanha, sem lista e sem pergunta. */
const REMARKS = new Set([
  "Para voltar ao atendimento automático, responda MENU.",
  "Nada mudou ainda. Confira e responda de novo:",
  "Esse horário acabou de ser ocupado.",
  "Esse horário acabou de ser ocupado. Você continua na lista de espera.",
  "Só para eu não errar:",
  "Ainda falta a sua confirmação.",
  "Olá!",
  "Tudo bem.",
]);

function readAlone(paragraph: string, now: number): Saying[] {
  for (const [pattern, reader] of ALONE) {
    const groups = match(`^${pattern}$`, paragraph);
    if (groups) return [reader(groups, now)];
  }
  if (REMARKS.has(paragraph)) return [{ kind: "remark", text: paragraph }];
  return [{ kind: "unknown", text: paragraph }];
}

function readOffer(groups: string[], now: number): Saying {
  const [, , , price = "", clock = ""] = groups;
  const { date } = localOf(now);
  const until = instantFrom(date, clock);
  // O prazo pode cair depois da meia-noite.
  const deadline = until < now ? instantFrom(date, clock) + 24 * 3_600_000 : until;
  return { kind: "offer", visit: visitFrom(groups, now), cents: centsOf(price), until: deadline };
}

const compiled = new Map<string, RegExp>();

/** Os grupos, ou nulo se não casa. Um grupo opcional que faltou vem vazio. */
function match(pattern: string, text: string): string[] | null {
  const expression = compiled.get(pattern) ?? new RegExp(pattern);
  compiled.set(pattern, expression);
  const found = expression.exec(text);
  return found && found.slice(1).map((group) => group ?? "");
}

const visitFrom = (
  [service = "", professional = "", moment = ""]: string[],
  now: number,
): Visit => ({
  service,
  professional,
  at: momentFrom(moment, now),
});

/** "quinta-feira, 04/03, às 10:00". */
function momentFrom(text: string, now: number): number {
  const [day = "", clock = ""] = text.split(", às ");
  return instantFrom(dateFrom(day, now), clock);
}

function instantFrom(date: string, clock: string): number {
  const [hours = NaN, minutes = NaN] = clock.split(":").map(Number);
  return instantOf(date, hours * 60 + minutes);
}

/** "quinta-feira, 04/03": o ano é o que deixa a data mais perto de hoje. */
function dateFrom(text: string, now: number): string {
  const [, day = "", month = ""] = /(\d\d)\/(\d\d)/.exec(text) ?? [];
  const today = localOf(now).date;
  const year = Number(today.slice(0, 4));
  const options = [year - 1, year, year + 1].map((each) => `${each}-${month}-${day}`);
  const distance = (date: string) => Math.abs(daysBetween(today, date));
  return options.reduce((best, date) => (distance(date) < distance(best) ? date : best));
}
