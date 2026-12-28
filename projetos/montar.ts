import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

// Junta o código de um projeto e a página dele em um arquivo só, que abre com dois cliques.
// Uso: `npm run page` na pasta do projeto. Sai em pagina/dist/index.html.

const folder = `${process.cwd()}/pagina`;
const { outputFiles } = await build({
  entryPoints: [`${folder}/page.ts`],
  ...{ bundle: true, write: false, format: "iife", target: "es2022", charset: "utf8" },
});
const [script] = outputFiles;
if (!script) throw new Error("O esbuild não devolveu nada.");

const page = await readFile(`${folder}/index.html`, "utf8");
const place = "/* página */";
if (!page.includes(place)) throw new Error(`Falta "${place}" em pagina/index.html.`);
await mkdir(`${folder}/dist`, { recursive: true });
// A função evita que um "$&" do código vire uma instrução do replace.
await writeFile(
  `${folder}/dist/index.html`,
  page.replace(place, () => script.text.replaceAll("</script", "<\\/script")),
);
console.log("Pronto: pagina/dist/index.html");
