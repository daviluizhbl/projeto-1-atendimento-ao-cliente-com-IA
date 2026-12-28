import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type * as ProviderModule from "@/server/modules/ai/anthropic-provider";
import type * as PromptsModule from "@/server/modules/ai/prompts";
import { Demo } from "../../site/test/bundle.ts";
import { LETTERS_PER_TOKEN, MESSAGES, READING } from "../src/research.ts";

// O que a conta supõe sobre o robô, medido no robô: a conversa é a do AgendaIA, a mesma que roda
// na página do projeto `site`. Se ele passar a mandar mais mensagens, é aqui que se descobre.

const MONDAY = new Date("2027-03-08T13:00:00-03:00");

/** A conversa inteira: quantas mensagens o robô mandou e quantas vezes a IA leu. */
async function talk(...texts: string[]) {
  const demo = new Demo(() => MONDAY);
  for (const text of texts) await demo.say(text);
  return {
    booked: demo.visitorAppointments().length,
    replies: demo.lines().filter(({ from }) => from === "business").length,
    readings: demo.readings(),
  };
}

void test("o robô marca com o número de mensagens que a conta supõe", async () => {
  const quick = await talk("Quero cortar o cabelo amanhã às 15h com o Bruno", "sim");
  assert.deepEqual(quick, { booked: 1, replies: MESSAGES.fewest, readings: 1 });
  const menu = await talk("oi", "1", "1", "1", "1", "1", "sim");
  assert.deepEqual(menu, { booked: 1, replies: MESSAGES.most, readings: 0 });
  const asking = await talk("Quanto custa a barba?");
  assert.deepEqual(asking, { booked: 0, replies: 1, readings: 1 });
});

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** O código do produto que monta o pedido à IA, com o SDK de verdade. */
async function loadProduct() {
  const folder = await mkdtemp(join(tmpdir(), "pedido-"));
  const { outputFiles } = await build({
    stdin: {
      contents: `export { createAnthropicProvider } from "@/server/modules/ai/anthropic-provider";
                 export { PROMPTS } from "@/server/modules/ai/prompts";`,
      ...{ resolveDir: root, loader: "ts" },
    },
    ...{ bundle: true, write: false, format: "cjs", platform: "node", target: "node22" },
    tsconfig: `${root}tsconfig.json`,
  });
  const file = join(folder, "pedido.cjs");
  await writeFile(file, outputFiles[0]?.text ?? "");
  const loaded: unknown = createRequire(import.meta.url)(file);
  await rm(folder, { recursive: true });
  return loaded as typeof ProviderModule & typeof PromptsModule;
}

void test("o pedido à IA cabe nos tokens que a conta supõe", async (t) => {
  const { createAnthropicProvider, PROMPTS } = await loadProduct();
  const sent: string[] = [];
  // Nada sai daqui: a rede devolve um erro, e só o tamanho do que iria interessa.
  t.mock.method(globalThis, "fetch", (_url: unknown, { body }: RequestInit) => {
    sent.push(String(body));
    return Promise.resolve(new Response("{}", { status: 500 }));
  });
  const provider = createAnthropicProvider("chave-de-mentira");
  const people = ["Rafael Costa", "Diego Martins", "Bruno Almeida"];
  const names = ["Corte masculino", "Barba completa", "Corte + barba", "Corte infantil"];
  const said = "Oi, boa tarde! Queria trocar o meu horário de quinta para sexta depois das 16h";
  const days = Array.from({ length: 14 }, (_, day) => [`2027-03-${day + 10}`, "quarta-feira"]);
  for (const talked of [0, 10]) {
    const context = {
      now: { date: "2027-03-08", weekday: "segunda-feira", time: "13:00" },
      upcoming_days: Object.fromEntries(days) as Record<string, string>,
      business: { name: "Barbearia do Largo", assistant_name: "Lara", tone: "descontraído" },
      services: [...names, "Sobrancelha", "Platinado"].map((name) => ({
        ...{ name, description: null, duration_minutes: 30, price: "R$ 45,00" },
        professionals: people,
      })),
      current_goal: null,
      history: Array.from({ length: talked }, () => ({ from: "customer" as const, text: said })),
      messages: [said],
    };
    const request = { model: "qualquer", system: PROMPTS.v1, context };
    await assert.rejects(provider.interpret(request, AbortSignal.timeout(5_000)));
  }
  const tokens = sent.map((body) => body.length / LETTERS_PER_TOKEN);
  assert.equal(tokens.length, 2);
  // O começo da conversa pede menos, e o fim, um pouco mais: a conta usa o meio.
  assert.ok((tokens[0] ?? 0) < READING.input, `${tokens[0]} tokens no começo`);
  assert.ok((tokens[1] ?? 0) < READING.input * 1.25, `${tokens[1]} tokens no fim`);
  assert.ok((tokens[1] ?? 0) > READING.input * 0.75, `${tokens[1]} tokens no fim`);
});
