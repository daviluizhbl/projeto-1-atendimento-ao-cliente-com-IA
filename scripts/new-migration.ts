import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

/**
 * Cria uma migration a partir do schema.prisma, sem aplicá-la.
 *
 * `prisma migrate dev --create-only` faria o mesmo, mas pergunta no terminal quando a
 * mudança tem algum aviso e desiste onde não há terminal, como nas sessões na nuvem.
 */
const name = process.argv[2] ?? "";
if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(name)) {
  console.error("Uso: npm run db:migrate:new -- nome_da_mudanca");
  process.exit(1);
}

const prisma = (...args: string[]): string =>
  execFileSync("npx", ["prisma", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

// A diferença é medida contra o banco local: ele precisa ter todas as migrations.
prisma("migrate", "deploy");
const sql = prisma(
  ...["migrate", "diff", "--script"],
  ...["--from-config-datasource", "--to-schema", "prisma/schema.prisma"],
);

const timestamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const folder = `prisma/migrations/${timestamp}_${name}`;
mkdirSync(folder);
writeFileSync(`${folder}/migration.sql`, sql);
console.log(`Criada em ${folder}. Revise e aplique com npm run db:migrate.`);
