import { fileURLToPath } from "node:url";
import type { Plugin } from "esbuild";

// O que o código do produto pede ao servidor, e o que o navegador põe no lugar. Só isto muda: as
// regras da conversa, da agenda e da fila são as do AgendaIA, lidas direto de `src/`.

const root = fileURLToPath(new URL("../../../", import.meta.url));
const here = (name: string) => fileURLToPath(new URL(`./stand-ins/${name}.ts`, import.meta.url));

/** Do arquivo do produto ao substituto dele. */
const STAND_INS = {
  // O Postgres.
  "src/server/platform/db/index.ts": "db",
  // O log do servidor.
  "src/server/platform/logging/logger.ts": "logger",
  // Variáveis de ambiente: aqui não há nenhuma.
  "src/server/platform/config/env.ts": "env",
  // Resumo criptográfico e ID de correlação, que vêm do Node.
  "src/server/platform/crypto.ts": "crypto",
  "src/server/platform/request-context.ts": "request-context",
  // Os modelos de IA: nenhuma mensagem sai do aparelho de quem visita a página.
  "src/server/modules/ai/anthropic-provider.ts": "no-model",
  "src/server/modules/ai/openai-provider.ts": "no-model",
  // O WhatsApp de verdade.
  "src/server/modules/messaging/whatsapp/cloud-provider.ts": "no-whatsapp",
};
export const ORIGINALS = Object.keys(STAND_INS);

const SWAPS = new Map(
  Object.entries(STAND_INS).map(([original, standIn]) => [root + original, here(standIn)]),
);

const NODE = new Map([
  ["node:util", here("util")],
  ["node:timers/promises", here("timers")],
]);

export const productInTheBrowser: Plugin = {
  name: "agendaia-no-navegador",
  setup(build) {
    // As mensagens de erro do Zod em cinquenta línguas: ninguém as lê aqui, e pesam muito.
    build.onResolve({ filter: /\/locales\/index\.js$/ }, () => ({ path: here("no-locales") }));
    build.onResolve({ filter: /^node:/ }, ({ path }) => {
      const standIn = NODE.get(path);
      // Um módulo do Node a mais quebraria a página em silêncio: melhor o build falhar.
      return standIn ? { path: standIn } : { errors: [{ text: `Falta um substituto: ${path}` }] };
    });
    build.onResolve({ filter: /.*/ }, async ({ path, resolveDir, importer, kind, pluginData }) => {
      if (pluginData === "seen" || !importer.startsWith(`${root}src/`)) return undefined;
      const found = await build.resolve(path, { resolveDir, importer, kind, pluginData: "seen" });
      const standIn = SWAPS.get(found.path);
      return standIn ? { path: standIn } : found;
    });
  },
};
