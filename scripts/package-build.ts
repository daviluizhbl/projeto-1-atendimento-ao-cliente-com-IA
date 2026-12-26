import { cpSync, rmSync } from "node:fs";
import { build } from "esbuild";

// Completa a pasta que o `next build` acabou de criar. Ela é tudo o que vai para o servidor.

const OUTPUT = ".next/standalone";

// O Next copia para lá o .env de quem fez o build, com as senhas que houver nele.
for (const file of [".env", ".env.production"]) rmSync(`${OUTPUT}/${file}`, { force: true });

// O que o navegador baixa. O servidor entrega estes arquivos, mas o Next não os copia.
cpSync(".next/static", `${OUTPUT}/.next/static`, { recursive: true });

// Cada um em um arquivo só, com as dependências dentro: o node_modules da pasta é o do site.
await build({
  entryPoints: {
    worker: "src/worker/main.ts",
    "worker-health": "src/worker/health.ts",
    "check-env": "scripts/check-env.ts",
  },
  outdir: OUTPUT,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  packages: "bundle",
  // Opcional, em C: o `pg` só a procura quando alguém pede por ela.
  external: ["pg-native"],
  platform: "node",
  target: "node22",
  format: "esm",
  // Há dependência que ainda usa `require`, e em um módulo ele não existe.
  banner: {
    js: 'import { createRequire as nodeRequire } from "node:module"; const require = nodeRequire(import.meta.url);',
  },
  // Com --enable-source-maps, o erro no log aponta para o arquivo de src/.
  sourcemap: true,
  sourcesContent: false,
  logLevel: "error",
});
