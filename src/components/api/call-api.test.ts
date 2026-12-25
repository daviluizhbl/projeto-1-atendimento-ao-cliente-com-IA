import * as z from "zod/mini";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callApi } from "./call-api";
import { alternativesIn, instant } from "./schemas";
import { ownScreen } from "./session";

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

  it("diz de quem é a tela, e avisa a moldura do painel quando a sessão já é de outro", async () => {
    const onChanged = vi.fn();
    const leave = ownScreen({ memberId: "rita", onChanged });
    const fetched = respondWith(refusal(412, { code: "session_changed" }));
    const { failure } = await callApi({ url: "/x" });
    // Não é conflito: buscar a página de novo traria os dados do outro negócio.
    expect(failure).toMatchObject({ code: "session_changed", isConflict: false });
    expect(fetched).toHaveBeenCalledWith(
      "/x",
      expect.objectContaining({ headers: { "x-member-id": "rita" } }),
    );
    expect(onChanged).toHaveBeenCalledOnce();

    leave();
    const outside = respondWith(new Response(null, { status: 204 }));
    await callApi({ url: "/x" });
    expect(outside).toHaveBeenCalledWith("/x", expect.objectContaining({ headers: {} }));
  });

  describe("desistir, também onde não existe AbortSignal.any", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(AbortSignal, "any").mockImplementation(() => {
        throw new TypeError("AbortSignal.any is not a function");
      });
      // Um servidor que nunca responde.
      const fetchForever = (_: string, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          const stop = () => reject(new DOMException("", "AbortError"));
          if (signal.aborted) stop();
          signal.addEventListener("abort", stop);
        });
      vi.stubGlobal("fetch", fetchForever);
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("quando o prazo passa", async () => {
      const { signal } = new AbortController();
      const answer = callApi({ url: "/x", signal });
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await answer).failure?.code).toBe("offline");
      expect(vi.getTimerCount()).toBe(0);
    });

    it("quando quem perguntou já não quer saber, antes ou durante", async () => {
      const controller = new AbortController();
      const asked = callApi({ url: "/x", signal: controller.signal });
      controller.abort();
      const tooLate = callApi({ url: "/x", signal: controller.signal });
      expect((await Promise.all([asked, tooLate])).map(({ failure }) => failure?.code)).toEqual([
        "offline",
        "offline",
      ]);
    });
  });
});
