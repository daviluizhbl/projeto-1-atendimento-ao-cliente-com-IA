import { pick, randomFrom, shuffled } from "../../comum/sorteio.ts";

// Os azulejos. Cada um é um quadrado de lado 1 com uma forma clara sobre o fundo; girar e repetir
// faz o desenho, como nos ladrilhos que Sébastien Truchet estudou em 1704.

const quarter = "M0 0H1A1 1 0 0 1 0 1Z";
const CORNER = "M0 0H.5A.5 .5 0 0 1 0 .5Z M1 1H.5A.5 .5 0 0 1 1 .5Z";

/** O desenho de cada módulo, em um quadrado de lado 1. */
export const MOTIFS = {
  /** Um quarto de círculo que ocupa o quadrado. */
  quarter,
  /** A metade cortada pela diagonal. */
  triangle: "M0 0H1L0 1Z",
  /** Uma folha entre dois cantos opostos. */
  leaf: "M0 0A1 1 0 0 1 1 1A1 1 0 0 1 0 0Z",
  /** Dois cantos arredondados: girados, viram círculos e ondas. */
  corners: CORNER,
  /** Um arco largo. */
  arch: "M0 0H1A1 1 0 0 1 0 1V.5A.5 .5 0 0 0 .5 0Z",
  /** Meio círculo apoiado em um lado. */
  half: "M0 0H1A.5 .5 0 0 1 0 0Z",
  /** Meio quadrado e um quarto de círculo. */
  sail: "M0 0H.5V1A.5 .5 0 0 1 0 .5Z",
} as const;

export type Motif = keyof typeof MOTIFS;

/** Quantos quartos de volta cada azulejo gira, conforme a linha e a coluna dele. */
export const TURNS = {
  /** Quatro azulejos em volta de um centro. */
  wheel: (x: number, y: number): number => [0, 1, 3, 2][(x % 2) + 2 * (y % 2)] ?? 0,
  same: (): number => 0,
  /** Um sim, um não, de cabeça para baixo. */
  flip: (x: number, y: number): number => ((x + y) % 2) * 2,
  /** Cada fileira espelha a de cima. */
  wave: (x: number, y: number): number => (y % 2 ? 3 : 0) + (x % 2 ? (y % 2 ? -1 : 1) : 0),
} as const;

/** As cores de um painel pronto: o fundo e a forma. */
export type Glaze = "cobalt" | "white" | "sky";

export interface Tiling {
  motif: Motif;
  turns: keyof typeof TURNS;
  glaze: Glaze;
}

const MOTIF_NAMES = Object.keys(MOTIFS) as Motif[];
const TURN_NAMES = Object.keys(TURNS) as (keyof typeof TURNS)[];
const GLAZES: Glaze[] = ["cobalt", "cobalt", "white", "sky"];

/** Os azulejos de `amount` pedidos. Vizinhos na lista nunca têm a mesma forma. */
export function tilingsFor(seed: number, amount: number): Tiling[] {
  const random = randomFrom(seed);
  const motifs = shuffled(random, MOTIF_NAMES);
  return Array.from({ length: amount }, (_order, index) => ({
    motif: motifs[index % motifs.length] ?? "quarter",
    turns: pick(random, TURN_NAMES),
    glaze: GLAZES[(index + seed) % GLAZES.length] ?? "cobalt",
  }));
}

/**
 * Os azulejos de um retângulo de `across` por `down`, prontos para um SVG com a mesma medida. O
 * `--step` de cada um diz a que distância ele está do canto, para virarem em onda.
 */
export function tilesOf(
  { motif, turns }: Pick<Tiling, "motif" | "turns">,
  across: number,
  down: number,
): string {
  const tiles: string[] = [];
  for (let y = 0; y < down; y += 1) {
    for (let x = 0; x < across; x += 1) {
      const turn = ((TURNS[turns](x, y) % 4) + 4) % 4;
      const spin = turn ? ` transform="rotate(${turn * 90} .5 .5)"` : "";
      tiles.push(
        `<g transform="translate(${x} ${y})"><g class="tile" style="--step:${x + y}">` +
          `<rect class="ground" width="1" height="1"/>` +
          `<path class="form" d="${MOTIFS[motif]}"${spin}/></g></g>`,
      );
    }
  }
  return tiles.join("");
}
