import { clockOf, isoOf, parseClock, parseIso, type IsoDate } from "./calendar.ts";
import { Canon } from "./canon.ts";
import { todayOf } from "./days.ts";
import { questionAbout } from "./describe.ts";
import {
  optionsOf,
  rangeOf,
  type Choice,
  type Clock,
  type HoursWindow,
  type RawDoubt,
} from "./options.ts";
import type { DaySpan, Doubt, HourSpan, Mention, Option, Reading, ReadOptions } from "./reading.ts";
import { assignRoles, isAtom, tokenize, type Role } from "./roles.ts";
import type { Days } from "./span.ts";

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

const optionFrom = ({ day, hours }: Partial<Choice>): Option => ({
  day: day ? daySpan(day) : null,
  hours: hours ? hourSpan(hours) : null,
});

/** Lê o dia e a hora de uma mensagem em português do Brasil. */
export function readWhen(text: string, { now, asked, open = USUAL_HOURS }: ReadOptions): Reading {
  const canon = new Canon(text);
  const clock: Clock = {
    today: todayOf(parseIso(now.date)),
    now: parseClock(now.time),
    open: { from: parseClock(open.from), to: parseClock(open.to) },
  };
  const tokens = tokenize(canon, { today: clock.today, now: clock.now, asked });
  const { prefers, keeps, isChanging } = assignRoles(tokens, canon);
  const inRole = (role: Role) => optionsOf(tokens, role, canon, clock);

  const [wanted, current] = [inRole("wanted"), inRole("current")];
  const unwanted = optionsOf(tokens, "unwanted", canon, clock, rangeOf(wanted.options));
  // Quem diz "não vou poder amanhã às 10h" também está falando do horário que tem.
  const { options: known } = current.options.length > 0 ? current : unwanted;
  const [had] = known;
  // "Amanhã às 9 não consigo mais, dá pra passar pras 11?".
  const isMoved = isChanging && had !== undefined && had.hours !== null;
  if (
    had &&
    known.length === 1 &&
    (current.options.length > 0 || keeps.day || keeps.hours || isMoved)
  ) {
    for (const option of wanted.options) {
      if (keeps.hours) option.hours ??= had.hours;
      // Em "mudar das 15 para as 16h", o dia continua o mesmo.
      if (option.day || !option.hours || !(keeps.day || isChanging)) continue;
      option.day = had.day;
      keeps.day ||= had.day !== null;
    }
  }

  // "Sexta meu filho tem prova, pode ser sexta à tarde?" não recusa a sexta inteira.
  const isTakenBack = ({ day, hours }: Choice) =>
    !hours &&
    day?.from === day?.to &&
    wanted.options.some(
      (option) => option.hours && option.day?.from === day?.from && option.day?.to === day?.to,
    );
  const refused = unwanted.options.filter((option) => !isTakenBack(option));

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
      options: [
        ...raw.days.map((day) => optionFrom({ day })),
        ...raw.hours.map((hours) => optionFrom({ hours })),
      ],
      question: questionAbout(raw, clock.today),
    });

  return {
    wanted: wanted.options.map(optionFrom),
    unwanted: refused.map(optionFrom),
    current: current.options.map(optionFrom),
    doubts: [...wanted.doubts.map(doubtOf("wanted")), ...current.doubts.map(doubtOf("current"))],
    mentions: tokens
      .filter(isAtom)
      // "Daqui a 2h" diz o dia e a hora com as mesmas palavras.
      .filter(({ from }, index, atoms) => from !== atoms[index - 1]?.from)
      .map(({ from, to, role }) => ({ ...quote(from, to), role })),
    prefers,
    keeps,
  };
}
