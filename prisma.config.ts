import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) process.loadEnvFile(".env");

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
