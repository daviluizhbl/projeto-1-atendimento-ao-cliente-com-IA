import type { ClockTime, IsoDate, Weekday } from "./calendar.ts";
import type { Role } from "./roles.ts";

/** De um dia a outro, os dois contando. Um dia só tem `from` igual a `to`. */
export interface DaySpan {
  from: IsoDate;
  /** Nulo quando não tem fim: "a partir de segunda", "toda quinta". */
  to: IsoDate | null;
  /** Só estes dias da semana, do domingo (0) ao sábado (6). Nulo: todos. */
  weekdays: Weekday[] | null;
}

/** De uma hora a outra, as duas contando. Uma hora exata tem `from` igual a `to`. */
export interface HourSpan {
  from: ClockTime;
  to: ClockTime;
  /** "Lá pelas 15h". */
  approximate: boolean;
}

/** Um dia, uma hora, ou os dois juntos. Nulo é o que não foi dito. */
export interface Option {
  day: DaySpan | null;
  hours: HourSpan | null;
}

export type DoubtKind =
  /** "Sexta que vem": a primeira ou a da outra semana? */
  | "which_week"
  /** "Qta": quarta ou quinta? */
  | "which_weekday"
  /** "Quarta", dito em uma quarta. */
  | "today_or_next_week"
  /** "Às 7": da manhã ou da noite? */
  | "am_pm"
  /** "Quinta, dia 10", e dia 10 é quarta. */
  | "weekday_mismatch"
  /** "Daqui a 15 dias": 15 ou 14? */
  | "fortnight"
  | "already_passed"
  /** "31/02", "às 25h". */
  | "does_not_exist";

export interface Doubt {
  kind: DoubtKind;
  /** Se a dúvida é sobre o que a pessoa quer ou sobre o horário que ela já tem. */
  role: "wanted" | "current";
  /** O trecho da mensagem. */
  text: string;
  /**
   * As datas (AAAA-MM-DD) ou horas (HH:MM) que pode ser. A primeira é a que está na leitura; as
   * outras, o que ela seria se a resposta fosse outra.
   */
  choices: (IsoDate | ClockTime)[];
  /** O que cada escolha quer dizer, por inteiro. É com isto que `settle` fecha a dúvida. */
  options: Option[];
  /** Pronta para mandar ao cliente. */
  question: string;
}

export interface Mention {
  text: string;
  start: number;
  end: number;
  role: Role;
}

export interface Reading {
  /** O que a pessoa quer. Mais de um item são alternativas, na ordem em que foram ditas. */
  wanted: Option[];
  unwanted: Option[];
  /** O horário que ela já tem, em "mudar de quinta para sexta". */
  current: Option[];
  doubts: Doubt[];
  mentions: Mention[];
  /** "O mais cedo possível" e "o último horário". */
  prefers: "earliest" | "latest" | null;
  /** "No mesmo horário", "no mesmo dia". */
  keeps: { day: boolean; hours: boolean };
}

export interface ReadOptions {
  /** O dia e a hora no fuso do negócio (veja `localNow`). */
  now: { date: IsoDate; time: ClockTime };
  /** O que acabou de ser perguntado. Com "time", a resposta "15" é uma hora. */
  asked?: "day" | "time" | undefined;
  /** Da primeira à última hora em que se atende. É o que decide se "às 7" é da manhã. */
  open?: { from: ClockTime; to: ClockTime } | undefined;
}
