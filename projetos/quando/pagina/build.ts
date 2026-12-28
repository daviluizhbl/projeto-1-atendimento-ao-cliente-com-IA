import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

// Junta a biblioteca e a página em um arquivo só, que abre com dois cliques e sem internet.
// Uso: `npm run page`. Sai em pagina/dist/index.html.

const here = import.meta.dirname;
const { outputFiles } = await build({
  entryPoints: [`${here}/page.ts`],
  ...{ bundle: true, write: false, format: "iife", target: "es2022", charset: "utf8" },
});
const [script] = outputFiles;
if (!script) throw new Error("O esbuild não devolveu nada.");

const page = await readFile(`${here}/index.html`, "utf8");
const place = "/* página */";
if (!page.includes(place)) throw new Error(`Falta "${place}" em pagina/index.html.`);
await mkdir(`${here}/dist`, { recursive: true });
// A função evita que um "$&" do código vire uma instrução do replace.
await writeFile(
  `${here}/dist/index.html`,
  page.replace(place, () => script.text.replaceAll("</script", "<\\/script")),
);
console.log("Pronto: pagina/dist/index.html");
