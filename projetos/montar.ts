import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build, type BuildOptions } from "esbuild";

// Junta o código de um projeto e a página dele em um arquivo só, que abre com dois cliques.
// Uso: `npm run page` na pasta do projeto. Sai em pagina/dist/index.html.

const PLACE = "/* página */";

/** Monta `pagina/` da pasta atual. O que houver em `pagina/fotos` vai junto, em arquivos à parte. */
export async function buildPage(options: BuildOptions = {}): Promise<void> {
  const folder = `${process.cwd()}/pagina`;
  const { outputFiles } = await build({
    entryPoints: [`${folder}/page.ts`],
    ...{ bundle: true, format: "iife", target: "es2022", charset: "utf8", ...options },
    write: false,
  });
  const [script] = outputFiles;
  if (!script) throw new Error("O esbuild não devolveu nada.");

  const page = await readFile(`${folder}/index.html`, "utf8");
  if (!page.includes(PLACE)) throw new Error(`Falta "${PLACE}" em pagina/index.html.`);
  await rm(`${folder}/dist`, { recursive: true, force: true });
  await mkdir(`${folder}/dist`, { recursive: true });
  // A função evita que um "$&" do código vire uma instrução do replace.
  await writeFile(
    `${folder}/dist/index.html`,
    page.replace(PLACE, () => script.text.replaceAll("</script", "<\\/script")),
  );
  await cp(`${folder}/fotos`, `${folder}/dist/fotos`, { recursive: true }).catch(ignoreMissing);
  console.log("Pronto: pagina/dist/index.html");
}

const ignoreMissing = (error: NodeJS.ErrnoException): void => {
  if (error.code !== "ENOENT") throw error;
};

if (import.meta.main) await buildPage();
