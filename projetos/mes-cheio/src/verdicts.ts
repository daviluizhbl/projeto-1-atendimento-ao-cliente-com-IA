// Quando conferir. Com uma coisa de cada vez, logo depois dela. Na correria, só no fim da janela,
// com tudo parado: no meio, a conta acusaria o que ainda não terminou de acontecer.

import type { Record as Log } from "./record.ts";
import type { Timeline } from "./timeline.ts";

/** Como a janela terminou. */
export interface Ending {
  /** O último instante dela. */
  end: number;
  /** Nada mudou na agenda enquanto ela durou. */
  isQuiet: boolean;
}

type Check = (ending: Ending) => void | Promise<void>;

export class Verdicts {
  readonly #timeline: Timeline;
  readonly #log: Log;
  readonly #isPatient: boolean;
  /** `at`: a hora de quem pediu. É com ela que a conta se refaz. */
  #waiting: { at: number; check: Check }[] = [];

  /** `isPatient`: esperar pelo fim da janela. */
  constructor(timeline: Timeline, log: Log, isPatient: boolean) {
    this.#timeline = timeline;
    this.#log = log;
    this.#isPatient = isPatient;
  }

  /** Confere de qualquer jeito. */
  async soon(check: Check): Promise<void> {
    const at = this.#timeline.now;
    if (this.#isPatient) this.#waiting.push({ at, check });
    else await check({ end: at, isQuiet: true });
  }

  /** Confere se a agenda continuou como estava. `what`: o que fica sem conferir se ela mudou. */
  ifQuiet(what: string, check: () => void | Promise<void>): Promise<void> {
    return this.soon(({ isQuiet }) => {
      if (isQuiet) return check();
      this.#log.count(`sem conferir, porque a agenda mudou junto: ${what}`);
    });
  }

  /** O fim da janela. */
  async settle(ending: Ending): Promise<void> {
    for (const { at, check } of this.#waiting.splice(0)) {
      await this.#timeline.run({ at, run: () => check(ending) });
    }
  }
}
