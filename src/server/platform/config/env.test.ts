import { describe, expect, it } from "vitest";
import { InvalidEnvError, parseEnv } from "./env";

const valid = {
  NODE_ENV: "development",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://app:segredo-do-banco@localhost:5432/agendaia",
  REDIS_URL: "redis://localhost:6379",
};

describe("parseEnv", () => {
  it("aceita o mínimo e preenche os padrões", () => {
    expect(parseEnv(valid)).toMatchObject({ LOG_LEVEL: "info", TRUSTED_PROXY_COUNT: 1 });
  });

  it("lista todas as variáveis com problema de uma vez", () => {
    expect(() => parseEnv({ NODE_ENV: "development" })).toThrow(InvalidEnvError);
    expect(() => parseEnv({ NODE_ENV: "development" })).toThrow(
      /APP_URL[\s\S]*DATABASE_URL[\s\S]*REDIS_URL/,
    );
  });

  it("não repete o valor recebido, que pode ser um segredo", () => {
    const attempt = () =>
      parseEnv({ ...valid, DATABASE_URL: "mysql://app:segredo-do-banco@host/db" });
    expect(attempt).toThrow(/DATABASE_URL/);
    expect(attempt).not.toThrow(/segredo-do-banco/);
  });

  it.each([
    ["https://app.exemplo.com", true],
    ["http://localhost:3100", true],
    ["http://app.exemplo.com", false],
  ])("em produção, APP_URL %s é aceita: %s", (APP_URL, accepted) => {
    const attempt = () => parseEnv({ ...valid, NODE_ENV: "production", APP_URL });
    if (accepted) expect(attempt).not.toThrow();
    else expect(attempt).toThrow(/APP_URL: em produção precisa ser https/);
  });

  it.each(["0", "-1", "1.5", "dois"])("recusa TRUSTED_PROXY_COUNT=%s", (TRUSTED_PROXY_COUNT) => {
    expect(() => parseEnv({ ...valid, TRUSTED_PROXY_COUNT })).toThrow(/TRUSTED_PROXY_COUNT/);
  });
});
