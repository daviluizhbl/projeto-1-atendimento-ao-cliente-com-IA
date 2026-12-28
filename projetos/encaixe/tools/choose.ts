import { writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { tryDay, type Game } from "../src/daily.ts";
import { isAbout, type Clue, type Puzzle } from "../src/puzzle.ts";
import { linesFor } from "../src/words.ts";

// Escolhe o sorteio de cada dia, entre os primeiros que dão certo: `node tools/choose.ts 400`.
// O resultado vai para src/chosen.ts, e a página não precisa procurar nada quando abre.
// Dia que já foi jogado não se troca: rode com o número de dias maior, e confira o começo.

/** Quantos quebra-cabeças prontos comparar antes de escolher. */
const COMPARED = 10;

/** Quanto mais variada a conversa, melhor. */
function quality({ orders }: Puzzle): number {
  const clues = orders.flatMap((order) => order.clues);
  const kinds = new Set(clues.map(({ kind }) => kind)).size;
  const quiet = orders.filter((order) => order.clues.length === 0).length;
  const exact = clues.filter(({ kind }) => kind === "at").length;
  return (
    2 * kinds +
    Math.min(4, clues.filter(isAbout).length) +
    0.5 * orders.length -
    3 * Math.max(0, quiet - 2) -
    3 * Math.max(0, exact - 1)
  );
}

/** Se cada recado do jogo tem a sua frase, sem repetir nenhuma. */
function hasOwnLines({ puzzle, theme }: Game): boolean {
  const times = new Map<Clue["kind"] | "none", number>();
  for (const { clues } of puzzle.orders) {
    for (const kind of clues.length ? clues.map((clue) => clue.kind) : ["none" as const]) {
      times.set(kind, (times.get(kind) ?? 0) + 1);
    }
  }
  return [...times].every(([kind, count]) => count <= linesFor(kind, theme.hasOwners));
}

function choose(number: number): number {
  let [best, highest, seen] = [-1, -Infinity, 0];
  for (let attempt = 0; seen < COMPARED && attempt < 1_000; attempt += 1) {
    const game = tryDay(number, attempt);
    if (!game || !hasOwnLines(game)) continue;
    seen += 1;
    const value = quality(game.puzzle);
    if (value > highest) [best, highest] = [attempt, value];
  }
  return best;
}

if (isMainThread) {
  const days = Number(process.argv[2] ?? 400);
  const chosen: number[] = Array.from({ length: days }, () => -1);
  const threads = availableParallelism();
  await Promise.all(
    Array.from({ length: threads }, (_thread, first) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { days, threads, first } });
      return new Promise<void>((resolve, reject) => {
        worker.on("message", ([number, attempt]: [number, number]) => {
          chosen[number - 1] = attempt;
        });
        worker.on("error", reject);
        worker.on("exit", () => resolve());
      });
    }),
  );
  if (chosen.includes(-1)) throw new Error(`Sem jogo para o dia ${chosen.indexOf(-1) + 1}.`);
  await writeFile(
    new URL("../src/chosen.ts", import.meta.url),
    `/** O sorteio de cada dia, a partir do jogo 1. Escolhido por \`tools/choose.ts\`. */\n// prettier-ignore\nexport const CHOSEN: readonly number[] = [\n${chosen
      .reduce<number[][]>((rows, attempt, index) => {
        if (index % 20 === 0) rows.push([]);
        rows.at(-1)?.push(attempt);
        return rows;
      }, [])
      .map((row) => `  ${row.join(", ")},`)
      .join("\n")}\n];\n`,
  );
  console.log(`${days} dias escolhidos.`);
} else {
  const { days, threads, first } = workerData as { days: number; threads: number; first: number };
  for (let number = first + 1; number <= days; number += threads) {
    parentPort?.postMessage([number, choose(number)]);
  }
}
