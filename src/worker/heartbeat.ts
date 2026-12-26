import { statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// O worker não atende pedidos, e ninguém tem como perguntar a ele se está bem. Ele toca um arquivo
// a cada varredura que deu certo, e quem o vigia olha há quanto tempo foi.

const FILE = join(tmpdir(), "agendaia-worker");
/** A varredura passa a cada segundo. O mesmo minuto que faz `GET /health` acusar a fila parada. */
const LIMIT_MS = 60_000;

export const beat = (): void => writeFileSync(FILE, "");

export function isBeating(now = Date.now()): boolean {
  const lastBeat = statSync(FILE, { throwIfNoEntry: false })?.mtimeMs;
  return lastBeat !== undefined && now - lastBeat < LIMIT_MS;
}
