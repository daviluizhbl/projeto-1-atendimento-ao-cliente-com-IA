import * as z from "zod/mini";
import { afterEach, describe, expect, it, vi } from "vitest";
import { callApi } from "./call-api";
import { alternativesIn, instant } from "./schemas";

const respondWith = (response: Response) => {
  const fetched = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetched);
  return fetched;
};

const refusal = (status: number, error: object, headers?: HeadersInit) =>
  Response.json({ error: { code: "x", message: "Não deu.", ...error } }, { status, headers });

afterEach(() => vi.unstubAllGlobals());

describe("callApi", () => {
  it("manda o corpo em JSON com a chave, e devolve o que o formato pede", async () => {
    const fetched = respondWith(
      Response.json({ at: "2027-03-01T12:00:00.000Z", segredo: "não pedido" }, { status: 201 }),
    );
    const schema = z.object({ at: instant });
    const answer = await callApi({ method: "POST", url: "/x", body: { a: 1 }, key: "k", schema });
    expect(answer).toEqual({ data: { at: new Date("2027-03-01T12:00:00Z") } });
    expect(fetched).toHaveBeenCalledWith("/x", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "k" },
      body: '{"a":1}',
      signal: expect.any(AbortSignal),
    });
  });

  it("204 sem formato pedido é sucesso", async () => {
    respondWith(new Response(null, { status: 204 }));
    expect(await callApi({ method: "DELETE", url: "/x" })).toEqual({ data: null });
  });

  it("campos recusados: a primeira mensagem de cada um", async () => {
    respondWith(refusal(422, { fields: { name: ["Informe.", "Outra."], phone: [] } }));
    expect((await callApi({ url: "/x" })).failure).toMatchObject({
      code: "x",
      message: "Não deu.",
      fields: { name: "Informe." },
      isConflict: false,
    });
  });

  it("horário ocupado traz as alternativas, já como instantes", async () => {
    const alternatives = [{ startsAt: "2027-03-01T12:00:00.000Z", professionalIds: ["p"] }];
    respondWith(refusal(409, { code: "slot_unavailable", alternatives }));
    const { failure } = await callApi({ url: "/x" });
    expect(alternativesIn(failure?.details)).toEqual([
      { startsAt: new Date("2027-03-01T12:00:00Z"), professionalIds: ["p"] },
    ]);
    expect(failure?.isConflict).toBe(true);
    expect(alternativesIn(null)).toEqual([]);
  });

  it("limite estourado: diz quanto falta, arredondando para cima", async () => {
    respondWith(refusal(429, {}, { "retry-after": "61" }));
    const { failure } = await callApi({ url: "/x" });
    expect(failure?.message).toBe("Muitas tentativas. Tente de novo em 2 minutos.");
  });

  it.each([
    ["HTML de um proxy", new Response("<html>Bad Gateway</html>", { status: 502 })],
    ["sucesso em um formato que a tela não conhece", Response.json({ outra: "coisa" })],
  ])("%s vira erro do servidor", async (_, response) => {
    respondWith(response);
    const { failure } = await callApi({ url: "/x", schema: z.object({ at: instant }) });
    expect(failure).toMatchObject({
      code: "server_down",
      message: "Algo deu errado do nosso lado. Tente de novo.",
    });
  });

  it("sem conexão", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect((await callApi({ url: "/x" })).failure).toMatchObject({
      code: "offline",
      message: "Não conseguimos conectar. Confira sua internet e tente de novo.",
    });
  });
});
