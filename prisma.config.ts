import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) process.loadEnvFile(".env");

// O aviso de atualização manda instalar o Prisma 8, que é outro produto (docs/DECISIONS.md, item 12).
process.env.PRISMA_HIDE_UPDATE_MESSAGE ??= "1";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // A CLI usa o dono do banco. O app nunca usa esta URL: ele entra com DATABASE_URL.
  // Vazio é aceito de propósito: `prisma generate` roda no `npm install`, sem banco.
  datasource: { url: process.env.DATABASE_ADMIN_URL ?? "" },
});
