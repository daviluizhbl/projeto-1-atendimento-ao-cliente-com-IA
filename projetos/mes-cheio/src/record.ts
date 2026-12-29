// O que aconteceu no mês: quantas vezes cada coisa, o que saiu errado e a conversa de cada um.

import { clockOf, localOf, shortDate } from "./local.ts";

export interface Finding {
  at: number;
  /** `broken`: não pode acontecer nunca. `odd`: pode, mas alguém deveria olhar. */
  level: "broken" | "odd";
  /** A regra quebrada, em poucas palavras: é por ela que os achados se juntam. */
  rule: string;
  detail: string;
  /** De quem é a conversa, se for de alguém. */
  who?: string;
}

export type Voice = "pessoa" | "robô" | "equipe" | "telefone" | "página" | "sistema";

export interface Line {
  at: number;
  who: string;
  voice: Voice;
  text: string;
}

export const stamp = (at: number): string => {
  const { date, minute } = localOf(at);
  const seconds = String(Math.floor(at / 1000) % 60).padStart(2, "0");
  return `${shortDate(date)} ${clockOf(minute)}:${seconds}`;
};

export class Record {
  readonly counts = new Map<string, number>();
  readonly findings: Finding[] = [];
  readonly lines: Line[] = [];

  count(name: string, by = 1): void {
    this.counts.set(name, this.of(name) + by);
  }

  of(name: string): number {
    return this.counts.get(name) ?? 0;
  }

  report(finding: Finding): void {
    this.findings.push(finding);
  }

  say(line: Line): void {
    this.lines.push(line);
  }

  /** A conversa de uma pessoa, para ler. */
  transcriptOf(who: string): string {
    return written(this.lines.filter((line) => line.who === who));
  }

  /** O que se dizia quando o achado apareceu. */
  aroundOf({ who, at }: Finding, before = 24, after = 4): string {
    const mine = this.lines.filter((line) => line.who === who);
    const next = mine.findIndex((line) => line.at > at);
    const middle = next < 0 ? mine.length : next;
    return written(mine.slice(Math.max(0, middle - before), middle + after));
  }
}

const written = (lines: readonly Line[]): string =>
  lines
    .map(({ at, voice, text }) => `${stamp(at)} ${voice}: ${text.replaceAll("\n", "\n    ")}`)
    .join("\n");
