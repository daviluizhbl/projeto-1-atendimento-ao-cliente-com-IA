import { wordsOf, type Word } from "./words.ts";

/** Uma regra casa a partir de uma palavra e só termina no fim de outra. */
export const rule = (source: string): RegExp => new RegExp(`(?:${source})(?= |$)`, "y");

export interface Found<Value> {
  value: Value;
  /** O índice da primeira palavra depois do trecho lido. */
  next: number;
}

export type Groups = Readonly<Record<string, string | undefined>>;

/** O texto já em palavras conhecidas, com como achar cada uma de volta no original. */
export class Canon {
  readonly words: readonly Word[];
  readonly #text: string;
  readonly #starts: number[] = [];
  /** De onde uma palavra termina, em `#text`, para o índice da seguinte. */
  readonly #nextByEnd = new Map<number, number>();

  constructor(original: string) {
    this.words = wordsOf(original);
    let length = 0;
    this.words.forEach(({ text }, index) => {
      this.#starts.push(length);
      this.#nextByEnd.set(length + text.length, index + 1);
      length += text.length + 1;
    });
    this.#text = this.words.map(({ text }) => text).join(" ");
  }

  read(pattern: RegExp, index: number): Found<Groups> | null {
    const start = this.#starts[index];
    if (start === undefined) return null;
    pattern.lastIndex = start;
    const match = pattern.exec(this.#text);
    if (!match) return null;
    const next = this.#nextByEnd.get(start + match[0].length);
    return next === undefined ? null : { value: match.groups ?? {}, next };
  }

  word(index: number): string {
    return this.words[index]?.text ?? "";
  }

  /** As palavras de `from` até antes de `to`, como as regras as leem. */
  slice(from: number, to = this.words.length): string {
    return this.words
      .slice(from, to)
      .map(({ text }) => text)
      .join(" ");
  }
}

/** Das leituras possíveis no mesmo ponto, a que explica mais palavras. No empate, a primeira. */
export function longest<Value>(candidates: readonly (Found<Value> | null)[]): Found<Value> | null {
  let best: Found<Value> | null = null;
  for (const candidate of candidates) {
    if (candidate && (best === null || candidate.next > best.next)) best = candidate;
  }
  return best;
}
