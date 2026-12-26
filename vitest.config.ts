import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { isolatedEnv } from "./tests/support/isolated-env.ts";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    env: isolatedEnv("integration"),
    projects: [
      { extends: true, test: { name: "unit", include: ["{src,evals}/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: "tests/support/global-setup.ts",
          setupFiles: "tests/support/deadlocks.ts",
          testTimeout: 15_000,
        },
      },
      {
        extends: true,
        test: {
          name: "worker",
          include: ["tests/worker/**/*.test.ts"],
          globalSetup: "tests/support/global-setup.ts",
          setupFiles: "tests/support/deadlocks.ts",
          env: isolatedEnv("worker"),
          // Cada teste sobe e derruba workers, que disputam o mesmo banco e a mesma fila.
          fileParallelism: false,
          testTimeout: 40_000,
        },
      },
    ],
  },
});
