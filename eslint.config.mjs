import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

// Fronteiras entre camadas (docs/ARCHITECTURE.md). Em flat config, a última regra que
// casa com o arquivo substitui as anteriores: por isso cada área monta a lista inteira.
// O "**/" pega também o caminho relativo ("../../platform/db/client").
const prismaClient = {
  group: ["**/generated/prisma/client", "**/generated/prisma/internal/*", "@prisma/client"],
  message: "Use withTenant ou withSystem, de @/server/platform/db.",
};
const rawDbClient = {
  group: ["**/db/client", "**/db/connection", "pg", "@prisma/adapter-pg"],
  message: "Importe de @/server/platform/db: o cliente direto escapa do isolamento entre negócios.",
};
const framework = {
  group: ["next", "next/*", "react", "react-dom", "**/app/**", "**/components/**"],
  message: "O worker usa este código: ele não depende de Next, React nem da interface.",
};
const server = {
  group: ["**/server/**"],
  message: "Componente não acessa o servidor: receba os dados por props.",
};

const restrictImports = (...patterns) => ({
  "no-restricted-imports": ["error", { patterns }],
});

export default defineConfig([
  globalIgnores([
    ".next/**",
    "next-env.d.ts",
    "src/generated/**",
    ".claude/worktrees/**",
    "playwright-report/**",
    "test-results/**",
  ]),
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { attributes: false } },
      ],
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      eqeqeq: "error",
    },
  },
  {
    files: ["src/**"],
    // Log vai pelo logger, que põe o correlation ID e censura dado pessoal.
    rules: { "no-console": "error", ...restrictImports(prismaClient, rawDbClient) },
  },
  {
    files: ["src/components/**"],
    rules: restrictImports(prismaClient, server),
  },
  {
    files: ["src/server/**", "src/worker/**"],
    rules: restrictImports(prismaClient, rawDbClient, framework),
  },
  {
    files: ["src/server/platform/db/**"],
    rules: restrictImports(framework),
  },
  prettier,
]);
