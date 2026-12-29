// Como as pessoas escrevem. Cada frase sai de uma lista de jeitos de dizer a mesma coisa; quem
// decide o que dizer é a pessoa (`person.ts`).

import { between, pick, type Random } from "../../comum/sorteio.ts";
import { addDays, daysBetween, instantOf, localOf } from "./local.ts";
import type { Subject } from "./reading.ts";

export const GREETINGS = ["oi", "Oi", "Olá", "bom dia", "Boa tarde", "oi, tudo bem?", "opa", "Oii"];
export const THANKS = [
  "obrigado",
  "Obrigada!",
  "valeu",
  "ok",
  "blz",
  "👍",
  "ok, obrigado",
  "Perfeito",
];
export const NUDGES = ["?", "oi?", "alguém?", "e aí?", "Oi"];
export const GIVE_UP = ["deixa pra lá", "desisto", "sair", "voltar"];
export const NO_THANKS = ["não, obrigado", "Não, obrigada!", "agora não, valeu"];
/** Ao aviso de uma mudança, quando ela não atrapalha. */
export const NOTED = [
  "ok",
  "Ok, obrigada",
  "beleza",
  "tá bom",
  "tudo bem",
  "combinado",
  "sem problemas",
  "obrigado por avisar",
  "Obrigada pelo aviso!",
  "👍",
];
/** Ao aviso de um horário novo que não serve. */
export const CANNOT = [
  "não posso",
  "não vou poder ir",
  "não vou conseguir",
  "nesse horário não consigo",
  "esse horário não dá pra mim",
  "infelizmente não posso",
];
/** Ao aviso de cancelamento, que convida a marcar outro. */
export const ANOTHER = [
  "sim",
  "quero marcar outro",
  "quero outro horário",
  "sim, quero marcar outro",
  "quero remarcar",
];
export const WANT_PERSON = [
  "atendente",
  "quero falar com uma pessoa",
  "falar com atendente",
  "tem alguém aí?",
];
export const COMPLAINTS = [
  "quero fazer uma reclamação, fui muito mal atendido",
  "vocês cobraram duas vezes no meu cartão",
  "tive uma alergia depois do atendimento",
  "isso é um absurdo, vou no procon",
];
export const QUESTIONS: Record<Subject, string[]> = {
  price: ["quanto custa?", "preço", "quais os valores?", "tabela de preços", "qual o valor?"],
  hours: [
    "que horas abrem?",
    "horário de funcionamento",
    "que horas vocês fecham?",
    "abrem no sábado?",
  ],
  address: ["qual o endereço?", "onde fica?", "como chego?"],
  payment: ["aceita pix?", "vocês parcelam?", "aceitam cartão?"],
};

const YES = [
  "sim",
  "Sim",
  "SIM",
  "sim!",
  "ss",
  "s",
  "Simm",
  "confirmo",
  "isso mesmo",
  "sim, por favor",
  "com certeza",
];
const YES_TO = {
  book: ["pode marcar", "pode agendar", "sim, pode marcar"],
  reschedule: ["pode remarcar", "pode mudar"],
  cancel: ["pode cancelar", "sim, pode cancelar"],
  attendance: ["vou", "vou sim", "pode contar comigo", "confirmo presença", "estarei aí"],
  offer: ["quero", "eu quero", "aceito", "quero sim"],
};
export type Asked = keyof typeof YES_TO;

const NO = ["não", "nao", "Não", "n", "não, obrigado", "agora não", "melhor não"];
const UNABLE = ["não posso", "não vou poder ir", "não vou conseguir"];

export const yesTo = (random: Random, asked: Asked): string =>
  random() < 0.3 ? pick(random, YES_TO[asked]) : pick(random, YES);

export const noTo = (random: Random, asked: Asked): string =>
  asked === "attendance" && random() < 0.5 ? pick(random, UNABLE) : pick(random, NO);

const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** O dia do jeito que se fala dele, só com formas que querem dizer mesmo esse dia. */
export function dayWords(random: Random, date: string, today: string): string {
  const ahead = daysBetween(today, date);
  const [, month = "", day = ""] = date.split("-");
  const forms = [`${day}/${month}`, `dia ${day}/${month}`];
  if (ahead === 0) return "hoje";
  if (ahead === 1) forms.push("amanhã", "amanhã", "amanhã");
  if (ahead === 2) forms.push("depois de amanhã");
  if (ahead >= 1 && ahead <= 6) {
    const name = WEEKDAYS[localOf(instantOf(date, 0)).weekday] ?? "";
    forms.push(name, name, name === "sábado" || name === "domingo" ? `no ${name}` : `na ${name}`);
  }
  // "Dia 5" é o próximo dia 5: só serve se ele vier antes de o mês dar a volta.
  const isNextOne = !Array.from({ length: ahead }, (_, index) => addDays(today, index)).some(
    (other) => other.endsWith(`-${day}`),
  );
  if (isNextOne) forms.push(`dia ${Number(day)}`, `dia ${Number(day)}`);
  return pick(random, forms);
}

/** Com `isDoubtful`, a hora caberia nas duas metades do dia: aí ninguém deixa de dizer qual é. */
export function timeWords(random: Random, minute: number, isDoubtful = false): string {
  const [hours, minutes] = [Math.floor(minute / 60), minute % 60];
  // A partir das 13, o próprio número já diz.
  if (isDoubtful && hours >= 1 && hours < 12) {
    const short = minutes === 0 ? `${hours}` : `${hours}h${String(minutes).padStart(2, "0")}`;
    const long = `${hours}:${String(minutes).padStart(2, "0")}`;
    const half = hours < 5 ? "da madrugada" : "da manhã";
    return `${pick(random, [short, `às ${short}`, long])} ${half}`;
  }
  const clock = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const forms = [clock, `às ${clock}`, `${hours}:${String(minutes).padStart(2, "0")}`];
  if (minutes === 0) forms.push(`${hours}h`, `às ${hours}h`, `as ${hours} horas`);
  else forms.push(`${hours}h${String(minutes).padStart(2, "0")}`);
  if (minutes === 0 && hours > 12) {
    forms.push(`${hours - 12} da ${hours >= 18 ? "noite" : "tarde"}`);
  }
  if (minutes === 0 && hours >= 6 && hours < 12) forms.push(`${hours} da manhã`);
  return pick(random, forms);
}

interface Details {
  service?: string;
  professional?: string;
  day?: string;
  time?: string;
}

const bits = ({ service, professional, day, time }: Details): string =>
  [service?.toLowerCase(), professional && `com ${professional}`, day, time]
    .filter(Boolean)
    .join(" ");

/** O pedido em uma frase, do vago ao completo. */
export function wantToBook(random: Random, details: Details): string {
  const said = bits(details);
  if (said === "") {
    return pick(random, [
      "quero marcar um horário",
      "queria agendar",
      "agendar",
      "quero marcar",
      "gostaria de marcar um horário",
    ]);
  }
  const lead = pick(random, [
    "quero marcar",
    "queria marcar",
    "quero agendar",
    "tem horário para",
    "tem vaga pra",
    "gostaria de agendar",
    "",
  ]);
  const question = lead.startsWith("tem ") ? "?" : "";
  return `${lead} ${said}${question}`.trim();
}

export function wantToChange(
  random: Random,
  doing: "reschedule" | "cancel",
  details: Details,
): string {
  const said = bits(details);
  const lead =
    doing === "cancel"
      ? pick(random, [
          "quero cancelar",
          "cancelar",
          "preciso desmarcar",
          "quero cancelar meu horário",
        ])
      : pick(random, [
          "quero remarcar",
          "remarcar",
          "preciso mudar meu horário",
          "queria remarcar meu horário",
        ]);
  return doing === "reschedule" && said ? `${lead} para ${said}` : lead;
}

/** Um erro de digitação em uma palavra grande. Resposta curta ninguém erra tanto. */
export function withTypo(random: Random, text: string): string {
  const words = text.split(" ");
  const long = words.flatMap((word, index) => (/^\p{L}{5,}$/u.test(word) ? [index] : []));
  if (long.length === 0) return text;
  const index = pick(random, long);
  const word = words[index] ?? "";
  const at = between(random, 1, word.length - 2);
  const [a = "", b = ""] = [word[at], word[at + 1]];
  words[index] = pick(random, [
    word.slice(0, at) + word.slice(at + 1),
    word.slice(0, at) + b + a + word.slice(at + 2),
    word.slice(0, at) + a + word.slice(at),
  ]);
  return words.join(" ");
}

/** Um "sim" que ninguém discutiria, na régua do simulador: não é a do AgendaIA. */
export function isYes(text: string): boolean {
  const said = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (
    /^(?:s+|si+m+|confirmo|isso mesmo|com certeza|vou|quero|eu quero|aceito|estarei ai)\b/.test(
      said,
    ) ||
    /^(?:confirmo presenca|vou sim|quero sim|pode (?:marcar|agendar|remarcar|mudar|cancelar|contar comigo))$/.test(
      said,
    )
  );
}
