import { CASTS, type Theme } from "./casts.ts";
import { generate, type Shape } from "./generate.ts";
import type { Place, Puzzle } from "./puzzle.ts";
import { randomFrom, type Random } from "../../comum/sorteio.ts";
import { rate, type Rating } from "./reason.ts";

export interface Game {
  puzzle: Puzzle;
  solution: Place[];
  theme: Theme;
  level: Level;
}

/** Do mais fácil ao mais difícil. */
export interface Level {
  name: string;
  shape: Shape;
  theme: keyof typeof CASTS;
  suits: (rating: Rating) => boolean;
}

const within = (value: number, [least, most]: [number, number]): boolean =>
  value >= least && value <= most;

/** Um nível por dia da semana, começando no domingo, como no `getDay` do JavaScript. */
export const WEEK: Level[] = [
  {
    ...{ name: "grande", theme: "tattoo" },
    shape: { columns: 4, slots: 8, busy: 6, orders: 13 },
    suits: ({ effort, deepest }) => within(effort, [5, 10]) && deepest <= 2,
  },
  {
    ...{ name: "fácil", theme: "barber" },
    shape: { columns: 2, slots: 8, busy: 2, orders: 8 },
    suits: ({ effort, openings }) => effort === 0 && openings >= 2,
  },
  {
    ...{ name: "leve", theme: "dentist" },
    shape: { columns: 3, slots: 7, busy: 4, orders: 9 },
    suits: ({ effort, openings }) => effort <= 1 && openings >= 1.6,
  },
  {
    ...{ name: "médio", theme: "pets" },
    shape: { columns: 3, slots: 7, busy: 4, orders: 9 },
    suits: ({ effort, deepest }) => within(effort, [2, 4]) && deepest <= 1,
  },
  {
    ...{ name: "firme", theme: "massage" },
    shape: { columns: 3, slots: 8, busy: 4, orders: 10 },
    suits: ({ effort, deepest }) => within(effort, [5, 8]) && deepest <= 1,
  },
  {
    ...{ name: "difícil", theme: "salon" },
    shape: { columns: 3, slots: 8, busy: 4, orders: 11 },
    suits: ({ effort, deepest }) => within(effort, [9, 13]) && deepest <= 2,
  },
  {
    ...{ name: "muito difícil", theme: "barber" },
    shape: { columns: 3, slots: 9, busy: 4, orders: 12 },
    suits: ({ effort, deepest }) => within(effort, [14, 24]) && deepest <= 3,
  },
];

// ─── Um jogo por dia ────────────────────────────────────────────────────────

const DAY = 86_400_000;
/** O jogo número 1 é o de 1º de dezembro de 2026. */
const FIRST = Date.UTC(2026, 11, 1);

/** O número do jogo do dia, no fuso de quem joga. */
export const numberOf = (date: Date): number =>
  Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - FIRST) / DAY) + 1;

/** O dia de um jogo, à meia-noite de quem joga. */
export const dateOf = (number: number): Date => new Date(2026, 11, number);

export const levelOf = (number: number): Level => WEEK[dateOf(number).getDay()] as Level;

/** Um sorteio de um nível, se ele der em um quebra-cabeça com a dificuldade certa. */
export function draw(level: Level, random: Random): Game | null {
  const theme: Theme = CASTS[level.theme];
  const made = generate(random, level.shape, theme);
  const rating = made && rate(made.puzzle);
  return made && rating && level.suits(rating) ? { ...made, theme, level } : null;
}

/** A semente de cada tentativa: mil para cada dia. */
const seedOf = (number: number, attempt: number): number => number * 1_000 + attempt;

export const tryDay = (number: number, attempt: number): Game | null =>
  draw(levelOf(number), randomFrom(seedOf(number, attempt)));

/** O jogo do dia. `known` diz qual sorteio já foi escolhido; sem ele, vale o primeiro que der. */
export function gameOf(number: number, known: readonly number[] = []): Game {
  const chosen = known[number - 1];
  const game = chosen === undefined ? null : tryDay(number, chosen);
  for (let attempt = 0; !game && attempt < 1_000; attempt += 1) {
    const found = tryDay(number, attempt);
    if (found) return found;
  }
  if (!game) throw new Error(`Nenhum sorteio serviu para o jogo ${number}.`);
  return game;
}
