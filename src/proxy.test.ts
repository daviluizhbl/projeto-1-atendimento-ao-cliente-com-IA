import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

const visit = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { headers }));

describe("proxy", () => {
  it.each(["/painel", "/painel/agenda"])("sem cookie, %s leva ao login", (path) => {
    const response = visit(path);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("deixa passar quem tem cookie e quem não vai ao painel", () => {
    const responses = [
      visit("/painel", { cookie: "agendaia_session=abc" }),
      visit("/login"),
      visit("/painel-de-outra-coisa"),
    ];
    expect(responses.map(({ headers }) => headers.get("location"))).toEqual([null, null, null]);
  });

  it("dá o mesmo correlation ID à página e à resposta", () => {
    const { headers } = visit("/login", { "x-correlation-id": "pedido-0001" });
    expect(headers.get("x-correlation-id")).toBe("pedido-0001");
    expect(headers.get("x-middleware-request-x-correlation-id")).toBe("pedido-0001");
  });

  describe("política de conteúdo", () => {
    const policyOf = ({ headers }: Response) => headers.get("content-security-policy") ?? "";
    /** O que o Next lê para marcar os scripts da página. */
    const givenToPage = ({ headers }: Response) =>
      headers.get("x-middleware-request-content-security-policy");

    it("cada visita tem o seu código, o mesmo para a página e para o navegador", () => {
      const [first, second] = [visit("/login"), visit("/login")];
      expect(policyOf(first)).toMatch(/script-src [^;]*'nonce-[\w-]{43}'/);
      expect(givenToPage(first)).toBe(policyOf(first));
      expect(policyOf(second)).not.toBe(policyOf(first));
    });

    it("não deixa quem visita escolher o código", () => {
      const forged = visit("/login", { "content-security-policy": "script-src 'nonce-meu'" });
      expect(givenToPage(forged)).toBe(policyOf(forged));
      expect(policyOf(forged)).not.toContain("nonce-meu");
    });

    it("não libera script solto nem eval, e vale também para a API", () => {
      for (const path of ["/login", "/api/auth/me"]) {
        const [scripts] = /script-src [^;]*/.exec(policyOf(visit(path))) ?? [];
        expect(scripts, path).toContain("'strict-dynamic'");
        expect(scripts, path).not.toContain("unsafe");
      }
    });
  });
});
