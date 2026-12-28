// A fila do que ainda vai acontecer, em tempo virtual. Nada espera: o relógio salta para a hora da
// próxima tarefa. Com a mesma semente, a ordem é sempre a mesma.

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Task {
  at: number;
  /** O que é, para o relatório e para quem depura. */
  label: string;
  run: () => void | Promise<void>;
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

  constructor(start: number) {
    this.#now = start;
  }

  get now(): number {
    return this.#now;
  }

  get size(): number {
    return this.#heap.length;
  }

  /** Marca para uma hora. No passado, vira "agora": o relógio não volta. */
  at(instant: number, label: string, run: Task["run"]): void {
    const entry = { at: Math.max(instant, this.#now), label, run, order: this.#scheduled++ };
    this.#heap.push(entry);
    this.#rise(this.#heap.length - 1);
  }

  after(wait: number, label: string, run: Task["run"]): void {
    this.at(this.#now + wait, label, run);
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
    this.#now = first.at;
    return first;
  }

  /** Tudo o que cai entre a próxima tarefa e `width` depois dela. O relógio vai para o fim. */
  takeWindow(width: number): Task[] {
    const start = this.next;
    if (start === null) return [];
    const tasks: Task[] = [];
    while (this.next !== null && this.next <= start + width) {
      const task = this.take();
      if (task) tasks.push(task);
    }
    this.#now = start + width;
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
