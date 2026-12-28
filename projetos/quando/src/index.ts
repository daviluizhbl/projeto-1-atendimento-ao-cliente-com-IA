import { clockOf, isoOf, parseClock, parseIso } from "./calendar.ts";
import type { ClockTime, IsoDate, Weekday } from "./calendar.ts";
import { Canon } from "./canon.ts";
import { todayOf } from "./days.ts";
import { questionAbout } from "./describe.ts";
import { optionsOf, type Choice, type Clock, type HoursWindow, type RawDoubt } from "./options.ts";
import { assignRoles, isAtom, tokenize, type Role } from "./roles.ts";
import type { Days } from "./span.ts";

export type { ClockTime, IsoDate, Weekday } from "./calendar.ts";
export type { Role } from "./roles.ts";
export { describe } from "./describe.ts";
export { accepts, exactDate, exactTime, slotsThatFit, type Slot } from "./match.ts";
export { localNow } from "./now.ts";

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

const USUAL_HOURS = { from: "07:00", to: "20:59" };

const daySpan = ({ from, to, weekdays }: Days): DaySpan => ({
  from: isoOf(from),
  to: to === null ? null : isoOf(to),
  weekdays: weekdays && [...weekdays],
});

const hourSpan = ({ from, to, isApproximate }: HoursWindow): HourSpan => ({
  from: clockOf(from),
  to: clockOf(to),
  approximate: isApproximate,
});

const optionFrom = ({ day, hours }: Choice): Option => ({
  day: day && daySpan(day),
  hours: hours && hourSpan(hours),
});

/** Lê o dia e a hora de uma mensagem em português do Brasil. */
export function readWhen(text: string, { now, asked, open = USUAL_HOURS }: ReadOptions): Reading {
  const canon = new Canon(text);
  const clock: Clock = {
    today: todayOf(parseIso(now.date)),
    now: parseClock(now.time),
    open: { from: parseClock(open.from), to: parseClock(open.to) },
  };
  const tokens = tokenize(canon, { today: clock.today, asked });
  const { prefers, keeps, isChanging } = assignRoles(tokens, canon);
  const inRole = (role: Role) => optionsOf(tokens, role, canon, clock);

  const [wanted, unwanted, current] = [inRole("wanted"), inRole("unwanted"), inRole("current")];
  // Quem diz "não vou poder amanhã às 10h" também está falando do horário que tem.
  const { options: known } = current.options.length > 0 ? current : unwanted;
  const [had] = known;
  if (had && known.length === 1 && (current.options.length > 0 || keeps.day || keeps.hours)) {
    for (const option of wanted.options) {
      if (keeps.hours) option.hours ??= had.hours;
      // Em "mudar das 15 para as 16h", o dia continua o mesmo.
      if (option.day || !option.hours || !(keeps.day || isChanging)) continue;
      option.day = had.day;
      keeps.day ||= had.day !== null;
    }
  }

  const quote = (from: number, to: number): Omit<Mention, "role"> => {
    const [start, end] = [canon.words[from]?.start ?? 0, canon.words[to - 1]?.end ?? 0];
    return { text: text.slice(start, end), start, end };
  };
  /** O que muda de uma leitura para a outra: em "até sexta que vem", é o fim. */
  const daysOf = (days: Days[]): IsoDate[] => {
    const isSameStart = new Set(days.map(({ from }) => from)).size < days.length;
    return days.map(({ from, to }) => isoOf(isSameStart ? (to ?? from) : from));
  };
  const doubtOf =
    (role: Doubt["role"]) =>
    (raw: RawDoubt): Doubt => ({
      kind: raw.kind,
      role,
      text: raw.words.map((words) => quote(...words).text).join(" "),
      choices:
        raw.about === "day"
          ? daysOf(raw.days)
          : raw.hours.map(({ from, to }) => clockOf(from === 0 ? to : from)),
      question: questionAbout(raw, clock.today),
    });

  return {
    wanted: wanted.options.map(optionFrom),
    unwanted: unwanted.options.map(optionFrom),
    current: current.options.map(optionFrom),
    doubts: [...wanted.doubts.map(doubtOf("wanted")), ...current.doubts.map(doubtOf("current"))],
    mentions: tokens.filter(isAtom).map(({ from, to, role }) => ({ ...quote(from, to), role })),
    prefers,
    keeps,
  };
}
