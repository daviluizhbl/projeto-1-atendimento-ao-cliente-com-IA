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
});
