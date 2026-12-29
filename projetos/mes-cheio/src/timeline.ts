// A fila do que ainda vai acontecer, em tempo virtual. Nada espera: o relógio salta para a hora da
// próxima tarefa. Com a mesma semente, e uma tarefa de cada vez, a ordem é sempre a mesma.

import { AsyncLocalStorage } from "node:async_hooks";

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Task {
  at: number;
  /** O que é, para o relatório e para quem depura. */
  label: string;
  run: () => void | Promise<void>;
  /** Precisa do mundo parado: não corre junto de nenhuma outra. */
  isAlone: boolean;
}

interface Entry extends Task {
  /** Duas tarefas na mesma hora acontecem na ordem em que foram marcadas. */
  order: number;
}

const isBefore = (a: Entry, b: Entry): boolean =>
  a.at < b.at || (a.at === b.at && a.order < b.order);

export class Timeline {
  #heap: Entry[] = [];
  #scheduled = 0;
  #now: number;
  /** As que correm juntas não têm todas a mesma hora: cada uma vê a sua. */
  readonly #mine = new AsyncLocalStorage<number>();

  constructor(start: number) {
    this.#now = start;
  }

  get now(): number {
    return this.#mine.getStore() ?? this.#now;
  }

  get size(): number {
    return this.#heap.length;
  }

  /** Marca para uma hora. No passado, vira "agora": o relógio não volta. */
  at(instant: number, label: string, run: Task["run"]): void {
    this.#push({ at: instant, label, run, isAlone: false });
  }

  after(wait: number, label: string, run: Task["run"]): void {
    this.at(this.now + wait, label, run);
  }

  /** O mesmo que `at`, para quem olha o conjunto e não pode ver nada pela metade. */
  alone(instant: number, label: string, run: Task["run"]): void {
    this.#push({ at: instant, label, run, isAlone: true });
  }

  /** Faz a tarefa na hora dela, por mais que as outras já tenham andado. */
  run({ at, run }: Pick<Task, "at" | "run">): void | Promise<void> {
    return this.#mine.run(at, run);
  }

  #push(task: Task): void {
    const at = Math.max(task.at, this.now);
    this.#heap.push({ ...task, at, order: this.#scheduled++ });
    this.#rise(this.#heap.length - 1);
  }

  /** A hora da próxima tarefa, ou nulo se não há nenhuma. */
  get next(): number | null {
    return this.#heap[0]?.at ?? null;
  }

  /** Tira a próxima tarefa e leva o relógio até a hora dela. */
  take(): Task | null {
    const [first] = this.#heap;
    const last = this.#heap.pop();
    if (!first || !last) return null;
    if (this.#heap.length > 0) {
      this.#heap[0] = last;
      this.#sink(0);
    }
    this.#now = Math.max(this.#now, first.at);
    return first;
  }

  /**
   * A próxima tarefa e as que vêm até `width` depois dela, para correrem juntas. O que elas marcarem
   * para dentro desse tempo fica para a vez seguinte: ninguém se adianta mais do que isso.
   */
  takeWindow(width: number): Task[] {
    const [first] = this.#heap;
    if (!first) return [];
    const until = first.at + width;
    const tasks: Task[] = [];
    for (let next = this.#heap[0]; next && next.at <= until; next = this.#heap[0]) {
      if (next.isAlone && tasks.length > 0) break;
      const task = this.take();
      if (task) tasks.push(task);
      if (next.isAlone) break;
    }
    return tasks;
  }

  #rise(index: number): void {
    const parent = (index - 1) >> 1;
    if (index === 0 || !this.#swapIf(index, parent)) return;
    this.#rise(parent);
  }

  #sink(index: number): void {
    const [left, right] = [2 * index + 1, 2 * index + 2];
    const smaller = this.#isBefore(right, left) ? right : left;
    if (this.#swapIf(smaller, index)) this.#sink(smaller);
  }

  #isBefore(a: number, b: number): boolean {
    const [first, second] = [this.#heap[a], this.#heap[b]];
    return first !== undefined && second !== undefined && isBefore(first, second);
  }

  #swapIf(below: number, above: number): boolean {
    const [child, parent] = [this.#heap[below], this.#heap[above]];
    if (!child || !parent || !isBefore(child, parent)) return false;
    this.#heap[above] = child;
    this.#heap[below] = parent;
    return true;
  }
}
