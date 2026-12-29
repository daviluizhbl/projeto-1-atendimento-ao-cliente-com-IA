// A prova de que a correria foi de verdade: quantas transações corriam juntas, e quantas esperavam
// umas pelas outras. Quem conta é o Postgres, espiado de tempos em tempos enquanto o resto corre.

import type { Admin } from "./database.ts";

export interface Contended {
  /** Quantas vezes se olhou com alguma transação aberta. */
  samples: number;
  /** Em quantas delas havia transação esperando a trava de outra. */
  waits: number;
  /** O máximo de transações abertas e de transações esperando, em uma olhada. */
  peak: number;
  waiting: number;
  /** Quantas vezes o banco precisou desfazer uma para soltar a outra. */
  deadlocks: number;
}

const EVERY_MS = 15;

export class Contention {
  readonly #admin: Admin;
  readonly #timer: NodeJS.Timeout;
  readonly #seen: Contended = { samples: 0, waits: 0, peak: 0, waiting: 0, deadlocks: 0 };
  #isLooking = false;

  constructor(admin: Admin) {
    this.#admin = admin;
    this.#timer = setInterval(() => void this.#look(), EVERY_MS);
  }

  async stop(): Promise<Contended> {
    clearInterval(this.#timer);
    const [stats] = await this.#admin.$queryRaw<{ deadlocks: bigint }[]>`
      SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()`;
    return { ...this.#seen, deadlocks: Number(stats?.deadlocks ?? 0) };
  }

  async #look(): Promise<void> {
    if (this.#isLooking) return;
    this.#isLooking = true;
    const [now] = await this.#admin.$queryRaw<{ open: number; waiting: number }[]>`
      SELECT count(*)::int AS open,
             (count(*) FILTER (WHERE wait_event_type = 'Lock'))::int AS waiting
      FROM pg_stat_activity
      WHERE datname = current_database() AND xact_start IS NOT NULL AND pid <> pg_backend_pid()`;
    this.#isLooking = false;
    if (!now || now.open === 0) return;
    const seen = this.#seen;
    seen.samples += 1;
    if (now.waiting > 0) seen.waits += 1;
    seen.peak = Math.max(seen.peak, now.open);
    seen.waiting = Math.max(seen.waiting, now.waiting);
  }
}
