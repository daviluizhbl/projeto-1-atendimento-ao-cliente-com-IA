import { formatDate, formatMinute } from "@/lib/format";
import { daysBetween } from "@/lib/time";
import type { Asked, FreeTime, Waiting } from "../demo/demo.ts";

// As frases que a página monta conforme a conversa anda. Sem nada do navegador: dá para testar.

/** O que a página precisa saber da conversa para escolher as palavras. */
export interface Moment {
  asked: Asked | null;
  waiting: Waiting | null;
  /** O próximo horário de quem visita. */
  booked: FreeTime | null;
  /** A última resposta do robô. */
  lastReply: string;
}

export interface Suggestion {
  label: string;
  /** O que é enviado no lugar da pessoa. */
  text: string;
}

const MAX_OPTIONS = 4;

/** "quarta", "sábado". */
export const weekdayName = (date: string): string =>
  formatDate(date, "short").split(/-feira|,/)[0] ?? "";

/** "17:00" vira "17h", e "17:30", "17h30". */
const spokenTime = (time: string): string => time.replace(":", "h").replace(/h00$/, "h");

/** Como um cliente pediria este horário. Daqui a uma semana ou mais, só o número não confunde. */
export function openingLine({ date, time }: FreeTime, today: string): string {
  const isFar = daysBetween(today, date) > 6;
  const day = isFar ? `dia ${date.slice(8)}/${date.slice(5, 7)}` : weekdayName(date);
  return `Oi! Quero corte e barba ${day} às ${spokenTime(time)}, tanto faz com quem`;
}

/** As opções numeradas que o robô ofereceu: "2. Diego Martins". */
export const optionsIn = (reply: string): Suggestion[] =>
  [...reply.matchAll(/^(\d+)\. (.+)$/gm)].map(([, number = "", label = ""]) => ({
    text: number,
    label: label.replace(/: R\$.*/, ""),
  }));

const same = (text: string): Suggestion => ({ text, label: text });

const [RESCHEDULE, CANCEL, BOOK, PRICE, PARKING] = [
  { label: "Remarcar", text: "Quero remarcar" },
  { label: "Cancelar", text: "Quero cancelar" },
  { label: "Marcar horário", text: "Quero marcar um horário" },
  { label: "Preço da barba", text: "Quanto custa a barba?" },
  same("Tem estacionamento?"),
];

/** Não é mensagem: começa outra conversa. */
export const RESTART: Suggestion = { label: "Recomeçar", text: "" };

/** Trinta respostas em uma hora: o robô parou, e nem MENU o traz de volta antes de ela passar. */
const isOverLimit = (waiting: Waiting | null): boolean => waiting?.reason === "too_many_replies";

/** O que oferecer para quem não quer digitar. */
export function suggestionsFor({ asked, waiting, booked, lastReply }: Moment): Suggestion[] {
  if (isOverLimit(waiting)) return [RESTART];
  if (waiting) return [same("MENU")];
  if (asked) return ["Sim", "Não"].map(same);
  const options = optionsIn(lastReply);
  if (options.length > 0) return options.slice(0, MAX_OPTIONS);
  return booked ? [RESCHEDULE, CANCEL, PARKING] : [BOOK, PRICE, PARKING];
}

/** O que a folha da agenda está mostrando. */
export function captionOf({ asked, waiting, booked }: Moment): string {
  if (isOverLimit(waiting)) {
    return "Depois de 30 respostas em uma hora, o robô para e chama a equipe: pode ser outro robô do outro lado. Para continuar o teste, toque em Recomeçar.";
  }
  if (waiting) return "A conversa está com a equipe. O robô só volta se você escrever MENU.";
  if (asked) {
    const when = `${weekdayName(asked.date)}, ${formatMinute(asked.startMinute)}`;
    return {
      book: `Nada foi marcado. O horário de ${when} espera o seu sim.`,
      reschedule: `O horário antigo continua marcado. O novo, de ${when}, espera o seu sim.`,
      cancel: `O horário de ${when} continua marcado até você dizer sim.`,
      attendance: `O lembrete saiu. O horário de ${when} fica amarelo até você responder.`,
    }[asked.kind];
  }
  if (booked)
    return `Seu horário está na agenda da equipe: ${weekdayName(booked.date)}, ${booked.time}.`;
  return "A agenda da equipe, com o que os outros clientes já marcaram.";
}

/** Por que o robô parou, com as palavras do painel. */
const REASONS: Partial<Record<Waiting["reason"], string>> = {
  requested: "O cliente pediu para falar com uma pessoa.",
  sensitive: "O assunto precisa de uma pessoa, e não de resposta automática.",
  not_understood: "O robô perguntou de novo e ainda não entendeu.",
  low_confidence: "O robô não teve certeza do que o cliente quer.",
  too_many_replies: "O robô respondeu vezes demais em uma hora.",
};
export const reasonOf = ({ reason }: Waiting): string =>
  REASONS[reason] ?? "O robô não conseguiu continuar sozinho.";
