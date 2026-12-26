import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Sem a transação, o Prisma deixa no banco o que veio antes de um erro, e em produção alguém teria
 * que desfazer à mão. Tire as duas linhas só do comando que não aceita transação, como CREATE
 * INDEX CONCURRENTLY. `schema-guards.test.ts` cobra.
 */
export const allOrNothing = (sql: string): string => `BEGIN;\n\n${sql}\nCOMMIT;\n`;

const prisma = (...args: string[]): string =>
  execFileSync("npx", ["prisma", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

/**
 * Cria uma migration a partir do schema.prisma, sem aplicá-la.
 *
 * `prisma migrate dev --create-only` faria o mesmo, mas pergunta no terminal quando a
 * mudança tem algum aviso e desiste onde não há terminal, como nas sessões na nuvem.
 */
function main(): void {
  const name = process.argv[2] ?? "";
  if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(name)) {
    console.error("Uso: npm run db:migrate:new -- nome_da_mudanca");
    process.exit(1);
  }

  // A diferença é medida contra o banco local: ele precisa ter todas as migrations.
  prisma("migrate", "deploy");
  const sql = prisma(
    ...["migrate", "diff", "--script"],
    ...["--from-config-datasource", "--to-schema", "prisma/schema.prisma"],
  );

  const timestamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const folder = `prisma/migrations/${timestamp}_${name}`;
  mkdirSync(folder);
  writeFileSync(`${folder}/migration.sql`, allOrNothing(sql));
  console.log(`Criada em ${folder}. Revise e aplique com npm run db:migrate.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
