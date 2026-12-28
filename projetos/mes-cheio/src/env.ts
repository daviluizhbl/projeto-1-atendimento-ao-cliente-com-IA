// O AgendaIA lê o ambiente uma vez só, na primeira vez que precisa dele. Por isso este arquivo é o
// primeiro import de quem usa o código do produto: depois já seria tarde.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { installVirtualDate } from "./virtual-date.ts";
import { installVirtualRandom } from "./virtual-random.ts";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const dotenv = `${ROOT}.env`;
if (existsSync(dotenv)) process.loadEnvFile(dotenv);

/** Um banco por processo, para várias sementes rodarem ao mesmo tempo. */
export const DATABASE = `agendaia_mes_cheio_${process.env.MES_CHEIO_BANCO ?? "1"}`;

const onOwnDatabase = (url: string | undefined, fallback: string): string => {
  const own = new URL(url ?? fallback);
  own.pathname = `/${DATABASE}`;
  return own.toString();
};

export const DATABASE_URL = onOwnDatabase(
  process.env.DATABASE_URL,
  "postgresql://agendaia_app:agendaia_app@localhost:5432/agendaia",
);
export const DATABASE_ADMIN_URL = onOwnDatabase(
  process.env.DATABASE_ADMIN_URL,
  "postgresql://agendaia_owner:agendaia_owner@localhost:5432/agendaia",
);

/** Os contadores de um mês não podem barrar os pedidos do outro. */
const onOwnRedis = (url = "redis://localhost:6379"): string => {
  const own = new URL(url);
  own.pathname = `/${7 + Number(process.env.MES_CHEIO_BANCO ?? "1")}`;
  return own.toString();
};

// O que não está aqui fica vazio de propósito: nada pode sair desta máquina.
Object.assign(process.env, {
  NODE_ENV: "test",
  APP_URL: "http://localhost:3000",
  LOG_LEVEL: "warn",
  DATABASE_URL,
  DATABASE_ADMIN_URL,
  REDIS_URL: onOwnRedis(process.env.REDIS_URL),
  WHATSAPP_APP_SECRET: "segredo-de-mentira-do-simulador",
  WHATSAPP_VERIFY_TOKEN: "verificacao-de-mentira-do-simulador",
  WHATSAPP_ACCESS_TOKEN: "",
  EMAIL_PROVIDER: "fake",
  AI_PROVIDER: "fake",
  AI_MODEL: "",
  ANTHROPIC_API_KEY: "",
  OPENAI_API_KEY: "",
});

installVirtualDate();
installVirtualRandom();
