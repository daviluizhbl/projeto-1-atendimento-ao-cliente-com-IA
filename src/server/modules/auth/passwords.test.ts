import type * as Argon2 from "@node-rs/argon2";
import { verify } from "@node-rs/argon2";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword, passwordMatches } from "./passwords";

vi.mock("@node-rs/argon2", async (importActual) => {
  const actual = await importActual<typeof Argon2>();
  return { ...actual, verify: vi.fn(actual.verify) };
});

describe("passwordMatches", () => {
  // Com chaves: o Vitest chamaria como limpeza a função que o beforeEach devolvesse.
  beforeEach(() => {
    vi.mocked(verify).mockClear();
  });

  it("aceita só a senha certa", async () => {
    const hash = await hashPassword("correta");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await passwordMatches("correta", hash)).toBe(true);
    expect(await passwordMatches("errada", hash)).toBe(false);
  });

  it("sem conta, faz o mesmo trabalho: o tempo não revela quem tem cadastro", async () => {
    expect(await passwordMatches("qualquer", undefined)).toBe(false);
    expect(verify).toHaveBeenCalledOnce();
    expect(vi.mocked(verify).mock.calls[0]?.[0]).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it("nem a senha por trás do hash de fachada abre uma conta que não existe", async () => {
    expect(await passwordMatches("nenhuma-conta-usa-esta-senha", undefined)).toBe(false);
  });
});
