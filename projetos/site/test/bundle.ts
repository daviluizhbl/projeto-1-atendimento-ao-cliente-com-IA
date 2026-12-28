import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import type * as TimeModule from "@/lib/time";
import type * as DemoModule from "../demo/demo.ts";
import type * as MemoryModule from "../demo/memory-db.ts";
import type * as SheetModule from "../pagina/sheet.ts";
import type * as WordsModule from "../pagina/words.ts";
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
const TESTED = [
  "../demo/demo.ts",
  "../demo/memory-db.ts",
  "../pagina/words.ts",
  "../pagina/sheet.ts",
  "@/lib/time",
];
await writeFile(file, await bundle(TESTED.map((name) => `export * from "${name}";`).join("\n")));
type PageModule = typeof WordsModule & typeof SheetModule & typeof TimeModule;
type Tested = typeof DemoModule & typeof MemoryModule & PageModule;
export const { Demo, MemoryDb, ...page } = (await import(pathToFileURL(file).href)) as Tested;
await rm(folder, { recursive: true });
