// Os IDs e os códigos que o AgendaIA e o Prisma sorteiam. Quando dois eventos vencem no mesmo
// instante, é o ID que desempata: sem isto, a mesma semente daria dois meses diferentes.

import nodeCrypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import type { Random } from "../../comum/sorteio.ts";
import { streamOf } from "./streams.ts";

let ids: Random = streamOf(0, "ids");

/** Daqui em diante, `crypto` sorteia os mesmos IDs a cada vez que se usar a mesma semente. */
export function installVirtualRandom(): void {
  const { webcrypto } = nodeCrypto;
  Object.defineProperty(webcrypto, "getRandomValues", { value: fill });
  Object.defineProperty(webcrypto, "randomUUID", { value: uuid });
  // `randomBytes` fica como está: o `pg` a usa a cada conexão nova, e quantas serão ninguém sabe.
  const randomInt = (end: number): number => Math.floor(ids() * end);
  Object.assign(nodeCrypto, { randomUUID: uuid, randomInt });
  syncBuiltinESMExports();
}

export const seedIds = (seed: number): void => {
  ids = streamOf(seed, "ids");
};

function fill<View extends NodeJS.ArrayBufferView>(view: View): View {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  for (const index of bytes.keys()) bytes[index] = Math.floor(ids() * 256);
  return view;
}

function uuid(): string {
  const bytes = fill(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
