// O ritmo do mês. No normal, uma coisa de cada vez: é o que permite conferir cada frase do robô e
// repetir o mês inteiro com a mesma semente. No lotado, também, mas com gente demais para a agenda,
// que é o que põe a lista de espera para trabalhar. Na correria, o que aconteceria ao longo do dia
// cai em poucos minutos e corre junto de verdade, para as travas do banco terem o que fazer.

import { instantOf, localOf } from "./local.ts";
import type { Shop } from "./shop.ts";
import { DAY, HOUR, MINUTE, SECOND } from "./timeline.ts";

export interface Pace {
  /** Quanto tempo do dia corre junto. Zero: uma tarefa de cada vez. */
  width: number;
  /** Quantas tarefas ao mesmo tempo, no máximo. */
  crowd: number;
  workers: number;
  /** Quantos eventos cada worker trata ao mesmo tempo. */
  hands: number;
  /** Quantas pessoas da equipe olham o painel, sem combinar entre si. */
  attendants: number;
  /** A procura, em vezes a de um mês normal. */
  demand: number;
  /** A chance de um pedido ir duas vezes no mesmo instante: o clique duplo. */
  doubled: number;
  /** O que se planeja para um dia cai todo nestes minutos dele. Nulo: espalhado. */
  burst: number | null;
  /** Quantas vezes por dia várias pessoas querem o mesmo horário no mesmo instante. */
  scrambles: number;
}

const STEADY: Pace = {
  width: 0,
  crowd: 1,
  workers: 1,
  hands: 1,
  attendants: 1,
  demand: 1,
  doubled: 0,
  burst: null,
  scrambles: 0,
};
const RUSH: Pace = {
  width: SECOND,
  crowd: 30,
  // Dois, como durante uma troca de versão, cada um com a concorrência do de verdade.
  workers: 2,
  hands: 10,
  attendants: 3,
  demand: 3,
  doubled: 0.1,
  burst: 4 * MINUTE,
  scrambles: 8,
};
export const PACES = {
  normal: STEADY,
  lotado: { ...STEADY, demand: 1.6, scrambles: 5 },
  correria: RUSH,
} satisfies Record<string, Pace>;
export type PaceName = keyof typeof PACES;

export const isRush = ({ width }: Pace): boolean => width > 0;

/** Leva uma hora planejada para a hora do aperto, se ela couber entre `after` e `before`. */
export type Gather = (at: number, after: number, before?: number) => number;

/** O aperto de cada dia começa uma hora depois da última abertura: há gente dos dois lados. */
export const gatherAt =
  (shop: Shop, { burst }: Pace): Gather =>
  (at, after, before = Infinity) => {
    if (burst === null) return at;
    const crowded = [at, at + DAY].map((each) => rushOf(shop, each) + (each % burst));
    return crowded.find((each) => after < each && each < before) ?? at;
  };

/** Quando começa o aperto do dia em que cai este instante. */
export function rushOf({ hours }: Shop, at: number): number {
  const { date, weekday } = localOf(at);
  const opens = hours.filter((open) => open.weekday === weekday).map(({ from }) => from);
  return instantOf(date, Math.max(11 * 60, ...opens)) + HOUR;
}

/** Faz todos, começando na ordem, com no máximo `size` ao mesmo tempo. */
export async function inPool<Item>(
  items: readonly Item[],
  size: number,
  work: (item: Item) => Promise<void>,
): Promise<void> {
  const queue = items.values();
  const hand = async (): Promise<void> => {
    for (const item of queue) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, hand));
}
