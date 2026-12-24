import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Redis } from "ioredis";
import { Client, escapeIdentifier } from "pg";
import { ensureAppRole } from "../../scripts/ensure-app-role";
import type { IsolatedEnv } from "./isolated-env";

/** Apaga o banco de teste e o refaz pelas migrations, como numa instalação nova. */
export async function recreateDatabase(env: IsolatedEnv): Promise<void> {
  const adminUrl = new URL(env.DATABASE_ADMIN_URL);
  const database = adminUrl.pathname.slice(1);
  if (!/^agendaia_(test|e2e|worker)$/.test(database)) {
    throw new Error(`Recusado: "${database}" não é um banco de teste.`);
  }

  adminUrl.pathname = "/postgres";
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(database)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${escapeIdentifier(database)}`);
    // Fuso errado de propósito, no nível que só a própria conexão vence: se ela deixar de
    // forçar UTC, os testes quebram, seja qual for a configuração do servidor.
    await client.query(
      `ALTER ROLE CURRENT_USER IN DATABASE ${escapeIdentifier(database)}
         SET timezone TO 'America/Sao_Paulo'`,
    );
  } finally {
    await client.end();
  }

  await promisify(execFile)("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, ...env },
  });
  await ensureAppRole(env);
  await clearRedis(env.REDIS_URL);
}

async function clearRedis(url: string): Promise<void> {
  const redis = new Redis(url);
  await redis.flushdb();
  await redis.quit();
}
