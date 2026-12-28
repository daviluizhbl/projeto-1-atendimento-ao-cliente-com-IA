// Cada parte do mundo sorteia da sua própria fonte. Assim, uma pessoa a mais na agenda não muda o
// que as outras fazem, e um achado continua lá quando se mexe em outra coisa.

import { randomFrom, type Random } from "../../comum/sorteio.ts";

/** FNV-1a: espalha bem textos parecidos. */
function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (const character of text) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  }
  return hash;
}

export const streamOf = (seed: number, name: string): Random =>
  randomFrom(hashOf(`${seed}/${name}`));

export const chance = (random: Random, probability: number): boolean => random() < probability;

/** Entre `from` e `to`, com mais sorteios perto de `from`: é como as esperas são na vida. */
export const wait = (random: Random, from: number, to: number): number =>
  Math.round(from * (to / from) ** random());
