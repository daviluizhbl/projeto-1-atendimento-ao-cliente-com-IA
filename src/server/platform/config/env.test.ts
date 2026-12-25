import { afterEach, describe, expect, it, vi } from "vitest";
import { exitIfEnvIsInvalid, InvalidEnvError, parseEnv } from "./env";

const valid = {
  NODE_ENV: "development",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://app:segredo-do-banco@localhost:5432/agendaia",
  REDIS_URL: "redis://localhost:6379",
};

describe("parseEnv", () => {
  it("aceita o mínimo e preenche os padrões", () => {
    expect(parseEnv(valid)).toMatchObject({
      LOG_LEVEL: "info",
      TRUSTED_PROXY_COUNT: 1,
      EMAIL_PROVIDER: "off",
      AI_PROVIDER: "off",
      AI_PROMPT_VERSION: "v1",
      WHATSAPP_API_VERSION: "v27.0",
    });
  });

  it("variável em branco vale como não definida", () => {
    const blank = {
      EMAIL_PROVIDER: "",
      AI_PROVIDER: "",
      AI_MODEL: "",
      AI_INPUT_PRICE_PER_MTOK: "",
      ANTHROPIC_API_KEY: "",
      WHATSAPP_APP_SECRET: "",
    };
    expect(parseEnv({ ...valid, ...blank })).toEqual(parseEnv(valid));
  });

  it.each([
    ["anthropic", "ANTHROPIC_API_KEY"],
    ["openai", "OPENAI_API_KEY"],
  ])("AI_PROVIDER=%s exige a chave e o modelo", (AI_PROVIDER, key) => {
    const env = { ...valid, AI_PROVIDER };
    expect(() => parseEnv(env)).toThrow(/AI_MODEL/);
    expect(() => parseEnv(env)).toThrow(new RegExp(key));
    const complete = { ...env, AI_MODEL: "um-modelo", [key]: "chave-de-teste-inventada" };
    expect(parseEnv(complete)).toMatchObject({ AI_PROVIDER, AI_MODEL: "um-modelo" });
  });

  it("segredo cortado na cópia é recusado sem aparecer no erro", () => {
    const attempt = () => parseEnv({ ...valid, WHATSAPP_APP_SECRET: "abc123" });
    expect(attempt).toThrow(/WHATSAPP_APP_SECRET: curta demais/);
    expect(attempt).not.toThrow(/abc123/);
  });

  it("lista todas as variáveis com problema de uma vez", () => {
    expect(() => parseEnv({ NODE_ENV: "development" })).toThrow(InvalidEnvError);
    expect(() => parseEnv({ NODE_ENV: "development" })).toThrow(
      /APP_URL[\s\S]*DATABASE_URL[\s\S]*REDIS_URL/,
    );
  });

  it.each(["app.exemplo.com", "ftp://app.exemplo.com", ""])(
    "explica o que falta quando APP_URL é '%s'",
    (APP_URL) => {
      expect(() => parseEnv({ ...valid, APP_URL })).toThrow(/APP_URL: informe o endereço público/);
    },
  );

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

describe("exitIfEnvIsInvalid", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("encerra o processo dizendo qual variável está errada", () => {
    vi.stubEnv("APP_URL", "app.exemplo.com");
    const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    exitIfEnvIsInvalid();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("APP_URL"));
  });

  it("não faz nada quando está tudo certo", () => {
    const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never);
    exitIfEnvIsInvalid();
    expect(exit).not.toHaveBeenCalled();
  });
});
