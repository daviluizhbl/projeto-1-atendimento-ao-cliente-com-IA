import { defineConfig, devices } from "@playwright/test";
import { isolatedEnv } from "./tests/support/isolated-env";

const env = isolatedEnv("e2e");
const port = new URL(env.APP_URL).port;
const LOAD = /load\.spec\.ts/;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: env.APP_URL,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "computador", testIgnore: LOAD, use: devices["Desktop Chrome"] },
    { name: "celular", testIgnore: LOAD, use: devices["Pixel 7"] },
    // Por último e sozinha: os tempos são dela, e ela não atrasa os outros testes. Só ela, com:
    // npm run test:e2e -- --project carga --no-deps
    { name: "carga", testMatch: LOAD, dependencies: ["computador", "celular"] },
  ],
  // Contra o build de produção: é ele que vai para o ar, e o modo dev esconde erros.
  webServer: {
    command: `npm run build && npm start -- -p ${port}`,
    // O banco só é criado depois, pelo globalSetup: espera uma página que não o consulta.
    url: `${env.APP_URL}/login`,
    env: { ...env, NODE_ENV: "production" },
    timeout: 180_000,
  },
});
