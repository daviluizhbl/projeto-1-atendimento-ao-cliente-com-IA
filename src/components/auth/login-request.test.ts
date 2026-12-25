import { afterEach, describe, expect, it, vi } from "vitest";
import { requestLogin } from "./login-request";

const respondWith = (response: Response) =>
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));

const refusal = (status: number, error: object, headers?: HeadersInit) =>
  Response.json({ error: { code: "x", correlationId: "y", ...error } }, { status, headers });

const attempt = () => requestLogin({ email: "ana@example.test", password: "segredo" });

afterEach(() => vi.unstubAllGlobals());

describe("requestLogin", () => {
  it("204 é sucesso", async () => {
    respondWith(new Response(null, { status: 204 }));
    expect(await attempt()).toBeNull();
  });

  it("credencial errada: a mensagem do servidor fica junto da senha", async () => {
    const code = "invalid_credentials";
    respondWith(refusal(401, { code, message: "E-mail ou senha incorretos." }));
    expect(await attempt()).toEqual({ password: "E-mail ou senha incorretos." });
  });

  it("campos inválidos: a primeira mensagem de cada campo, sem o recado geral", async () => {
    const fields = {
      email: ["Informe um e-mail válido.", "Outra."],
      password: ["Informe a senha."],
    };
    respondWith(refusal(422, { message: "Confira os campos destacados.", fields }));
    expect(await attempt()).toEqual({
      email: "Informe um e-mail válido.",
      password: "Informe a senha.",
    });
  });

  it("acesso desativado: recado do formulário inteiro", async () => {
    respondWith(refusal(403, { message: "Seu acesso está desativado." }));
    expect(await attempt()).toEqual({ form: "Seu acesso está desativado." });
  });

  it("limite estourado: diz quanto falta, arredondando para cima", async () => {
    respondWith(refusal(429, { message: "Aguarde alguns minutos." }, { "retry-after": "61" }));
    expect(await attempt()).toEqual({ form: "Muitas tentativas. Tente de novo em 2 minutos." });
  });

  it("limite estourado sem Retry-After: fica a mensagem do servidor", async () => {
    respondWith(refusal(429, { message: "Aguarde alguns minutos." }));
    expect(await attempt()).toEqual({ form: "Aguarde alguns minutos." });
  });

  it("resposta que não é da API (502 de um proxy) vira erro do servidor", async () => {
    respondWith(new Response("<html>Bad Gateway</html>", { status: 502 }));
    expect(await attempt()).toEqual({ form: "Algo deu errado do nosso lado. Tente de novo." });
  });

  it("sem conexão", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect(await attempt()).toEqual({
      form: "Não conseguimos conectar. Confira sua internet e tente de novo.",
    });
  });
});
