import type { Mark, Play } from "./play.ts";
import { fits, type Place, type Puzzle } from "./puzzle.ts";

// O que fica guardado no aparelho de quem joga: os jogos fechados e a partida do dia. Texto que
// veio do aparelho pode ter sido mexido, então cada campo é conferido antes de valer.

/** Um jogo do dia que foi fechado. */
export interface Done {
  seconds: number;
  hints: number;
  /** O jogo do dia em que foi fechado: igual ao número dele quando foi no dia certo. */
  on: number;
}

export type History = ReadonlyMap<number, Done>;

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

export function parsed(text: string | null): unknown {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
}

export function historyFrom(text: string | null): History {
  const saved = parsed(text);
  const history = new Map<number, Done>();
  if (!Array.isArray(saved)) return history;
  for (const row of saved as unknown[]) {
    if (!Array.isArray(row)) continue;
    const [number, seconds, hints, on] = row as unknown[];
    if (!isCount(number) || !isCount(seconds) || !isCount(hints) || !isCount(on)) continue;
    if (number > 0) history.set(number, { seconds, hints, on });
  }
  return history;
}

export const textOf = (history: History): string =>
  JSON.stringify(
    [...history].map(([number, { seconds, hints, on }]) => [number, seconds, hints, on]),
  );

/** Guarda a primeira vez que o jogo foi fechado. Jogar de novo não melhora nem piora. */
export function withDone(history: History, number: number, done: Done): History {
  return history.has(number) ? history : new Map([...history, [number, done]]);
}

// ─── A partida em andamento ─────────────────────────────────────────────────

/** Uma partida guardada. Desfazer não sobrevive a fechar a página. */
export interface Saved {
  play: Play;
  seconds: number;
}

/** O formato guardado: curto, porque fica no aparelho uma partida por dia aberto. */
export const savedText = ({ play, seconds }: Saved): unknown => ({
  p: play.places.map((place) => place && [place.column, place.slot]),
  m: play.missed.map(Number),
  h: play.helped.map(Number),
  s: play.settled,
  t: seconds,
});

const flagsFrom = (value: unknown, length: number): boolean[] | null =>
  Array.isArray(value) && value.length === length ? value.map((flag) => flag === 1) : null;

const placeFrom = (value: unknown): Place | null | undefined => {
  if (value === null) return null;
  if (!Array.isArray(value)) return undefined;
  const [column, slot] = value as unknown[];
  return isCount(column) && isCount(slot) ? { column, slot } : undefined;
};

/** A partida guardada, se ela ainda serve para este jogo. */
export function savedFrom(value: unknown, puzzle: Puzzle): Saved | null {
  if (typeof value !== "object" || value === null) return null;
  const { p, m, h, s, t } = value as Record<string, unknown>;
  const total = puzzle.orders.length;
  if (!Array.isArray(p) || p.length !== total || !isCount(t)) return null;
  const found = p.map(placeFrom);
  if (found.includes(undefined)) return null;
  const places = found.map((place) => place ?? null);
  if (!places.every((place, order) => !place || fits(puzzle, places, order, place))) return null;
  const [missed, helped] = [flagsFrom(m, total), flagsFrom(h, total)];
  const settled = Array.isArray(s) ? s.filter(isCount).filter((order) => order < total) : null;
  if (!missed || !helped || !settled) return null;
  return { play: { places, held: null, past: [], missed, helped, settled }, seconds: t };
}

// ─── Os dias seguidos e o que se diz do resultado ───────────────────────────

export interface Streak {
  /** Dias seguidos até hoje. O de hoje ainda em aberto não quebra a conta. */
  now: number;
  best: number;
}

/** Só contam os jogos fechados no próprio dia. */
export function streakOf(history: History, today: number): Streak {
  const onTime = new Set([...history].flatMap(([number, { on }]) => (on === number ? number : [])));
  const lengthTo = (last: number): number => {
    let length = 0;
    while (onTime.has(last - length)) length += 1;
    return length;
  };
  const best = Math.max(0, ...[...onTime].map(lengthTo));
  return { now: lengthTo(onTime.has(today) ? today : today - 1), best };
}

/** "45 s", "3 min 12 s" ou "1 h 5 min". */
export function spent(seconds: number): string {
  const [hours, minutes, rest] = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ];
  if (hours) return `${hours} h${minutes ? ` ${minutes} min` : ""}`;
  return minutes ? `${minutes} min${rest ? ` ${rest} s` : ""}` : `${rest} s`;
}

export const hintsUsed = (hints: number): string =>
  hints === 0 ? "sem dica" : hints === 1 ? "com 1 dica" : `com ${hints} dicas`;

const SQUARE: Record<Mark, string> = { first: "🟦", later: "⬜", hint: "🟨" };

/** O resultado para mandar a alguém: conta como foi, e não onde ninguém ficou. */
export const shared = (
  title: string,
  marks: Mark[],
  { seconds, hints }: Pick<Done, "seconds" | "hints">,
): string =>
  [
    title,
    marks.map((mark) => SQUARE[mark]).join(""),
    `Fechei em ${spent(seconds)}, ${hintsUsed(hints)}.`,
  ].join("\n");
