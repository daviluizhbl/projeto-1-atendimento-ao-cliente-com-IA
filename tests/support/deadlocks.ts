import { afterEach, beforeAll, beforeEach, expect } from "vitest";
import { isDeadlock } from "@/server/platform/db/errors";
import { getLogger } from "@/server/platform/logging/logger";

// Vale para todo teste com banco. Quando duas transações se travam, o Postgres desfaz uma delas, e
// quase sempre ela tenta de novo e consegue: sem isto o teste passaria com o impasse lá dentro, até
// o dia em que o desfeito fosse o lado que não tenta.

/** Os erros, e não quantas vezes foram para o log: a fila registra de novo o que a transação já disse. */
const undone = new Set<unknown>();
let provoked = 0;

/** Para o teste que provoca um impasse de propósito. */
export const expectDeadlock = (): void => {
  provoked += 1;
};

beforeAll(() => {
  // Aqui, e não ao carregar o arquivo: o logger lê o ambiente, e há teste que o muda antes disso.
  const logger = getLogger();
  const warn = logger.warn.bind(logger) as (...line: unknown[]) => void;
  logger.warn = (...line: unknown[]) => {
    const { err } = line[0] as { err?: unknown };
    if (isDeadlock(err)) undone.add(err);
    warn(...line);
  };
});

beforeEach(() => {
  undone.clear();
  provoked = 0;
});

afterEach(() => {
  expect(undone.size, "transações que o banco desfez para destravar outra").toBe(provoked);
});
