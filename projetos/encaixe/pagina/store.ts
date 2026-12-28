import type { Puzzle } from "../src/puzzle.ts";
import {
  historyFrom,
  parsed,
  savedFrom,
  savedText,
  textOf,
  type History,
  type Saved,
} from "../src/record.ts";

// O que fica no aparelho. Sem onde guardar, o jogo funciona e só não lembra na próxima visita.

const HISTORY = "encaixe:fechados";
const PLAYS = "encaixe:partidas";
/** Quantas partidas em andamento guardar. */
const MOST_PLAYS = 14;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, text: string): void {
  try {
    localStorage.setItem(key, text);
  } catch {
    // Navegação anônima ou espaço cheio.
  }
}

export const readHistory = (): History => historyFrom(read(HISTORY));
export const writeHistory = (history: History): void => write(HISTORY, textOf(history));

/** As partidas, cada uma com o número do jogo, da que está parada há mais tempo à última. */
const readPlays = (): [number, unknown][] => {
  const saved = parsed(read(PLAYS));
  if (!Array.isArray(saved)) return [];
  return (saved as unknown[]).flatMap((row): [number, unknown][] =>
    Array.isArray(row) && typeof row[0] === "number" ? [[row[0], row[1]]] : [],
  );
};

export const readPlay = (number: number, puzzle: Puzzle): Saved | null =>
  savedFrom(new Map(readPlays()).get(number), puzzle);

/** Guarda a partida, e joga fora as paradas há mais tempo. */
export function writePlay(number: number, saved: Saved | null): void {
  const others = readPlays().filter(([other]) => other !== number);
  const all = saved ? [...others, [number, savedText(saved)]] : others;
  write(PLAYS, JSON.stringify(all.slice(-MOST_PLAYS)));
}
