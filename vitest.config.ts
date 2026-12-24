import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { isolatedEnv } from "./tests/support/isolated-env.ts";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    env: isolatedEnv("integration"),
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: "tests/support/global-setup.ts",
          testTimeout: 15_000,
        },
      },
    ],
  },
});
