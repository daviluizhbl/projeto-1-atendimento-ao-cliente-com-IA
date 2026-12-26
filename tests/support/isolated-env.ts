import { existsSync } from "node:fs";

const TARGETS = {
  integration: { database: "agendaia_test", redisIndex: 1, APP_URL: "http://localhost:3000" },
  e2e: { database: "agendaia_e2e", redisIndex: 2, APP_URL: "http://localhost:3100" },
  // À parte: o worker varre o banco inteiro e pegaria os eventos dos outros testes.
  worker: { database: "agendaia_worker", redisIndex: 3, APP_URL: "http://localhost:3000" },
};

/** Vence o .env de quem programa: nenhum teste manda mensagem, gasta token ou usa chave real. */
const NO_REAL_SERVICE = {
  WHATSAPP_APP_SECRET: "segredo-so-dos-testes",
  WHATSAPP_VERIFY_TOKEN: "verificacao-so-dos-testes",
  WHATSAPP_ACCESS_TOKEN: "",
  EMAIL_PROVIDER: "fake",
  AI_PROVIDER: "fake",
  AI_MODEL: "",
  AI_PROMPT_VERSION: "",
  AI_INPUT_PRICE_PER_MTOK: "",
  AI_OUTPUT_PRICE_PER_MTOK: "",
  ANTHROPIC_API_KEY: "",
  OPENAI_API_KEY: "",
};

export type IsolatedEnv = ReturnType<typeof isolatedEnv>;

/** Os servidores do .env, em outro banco: nenhum teste toca nos dados de desenvolvimento. */
export function isolatedEnv(target: keyof typeof TARGETS) {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { database, redisIndex, APP_URL } = TARGETS[target];
  return {
    APP_URL,
    LOG_LEVEL: "error",
    DATABASE_URL: withPath("DATABASE_URL", database),
    DATABASE_ADMIN_URL: withPath("DATABASE_ADMIN_URL", database),
    REDIS_URL: withPath("REDIS_URL", String(redisIndex)),
    ...NO_REAL_SERVICE,
  };
}

function withPath(variable: string, path: string): string {
  const value = process.env[variable];
  if (!value) throw new Error(`Defina ${variable} (copie .env.example para .env).`);
  const url = new URL(value);
  url.pathname = `/${path}`;
  return url.toString();
}
