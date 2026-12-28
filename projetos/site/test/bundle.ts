import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import type * as DemoModule from "../demo/demo.ts";
import type * as MemoryModule from "../demo/memory-db.ts";
import { productInTheBrowser } from "../demo/swaps.ts";

// Os testes rodam o mesmo pacote que vai para a página, com as mesmas trocas.

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export async function bundle(entry: string, options: { minify?: boolean } = {}): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: path("."), loader: "ts" },
    ...{ bundle: true, write: false, format: "esm", target: "es2022", charset: "utf8" },
    ...{ plugins: [productInTheBrowser], tsconfig: path("../../../tsconfig.json"), ...options },
  });
  return outputFiles[0]?.text ?? "";
}

const folder = await mkdtemp(join(tmpdir(), "demonstracao-"));
const file = join(folder, "demo.mjs");
await writeFile(
  file,
  await bundle('export * from "../demo/demo.ts"; export * from "../demo/memory-db.ts";'),
);
export const { Demo, MemoryDb } = (await import(pathToFileURL(file).href)) as typeof DemoModule &
  typeof MemoryModule;
await rm(folder, { recursive: true });
