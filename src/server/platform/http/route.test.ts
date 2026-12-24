import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ForbiddenError, RateLimitedError } from "../errors";
import { route } from "./route";

const ENDPOINT = "http://localhost:3000/api/teste";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

/** Corpo que chega aos pedaços. O tipo do navegador ainda não conhece `duplex`, que o Node exige. */
const postStream = (body: ReadableStream) =>
  new Request(ENDPOINT, { method: "POST", body, duplex: "half" } as RequestInit);

const echo = route({ body: z.strictObject({ nome: z.string().min(1) }) }, async ({ body }) =>
  Response.json(body),
);

const failing = (error: unknown) =>
  route({}, async () => {
    throw error;
  });

describe("route", () => {
  it("entrega o corpo validado e nunca deixa a resposta em cache", async () => {
    const response = await echo(post({ nome: "Ana" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ nome: "Ana" });
  });

  it("devolve o correlation ID recebido e o repete no erro", async () => {
    const response = await echo(post({}, { "x-correlation-id": "pedido-0001" }));
    expect(response.headers.get("x-correlation-id")).toBe("pedido-0001");
    expect(await response.json()).toMatchObject({ error: { correlationId: "pedido-0001" } });
  });

  it("troca um correlation ID malformado, que poderia sujar o log", async () => {
    const response = await echo(post({ nome: "Ana" }, { "x-correlation-id": "a b;c" }));
    expect(response.headers.get("x-correlation-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("aponta os campos inválidos com 422", async () => {
    const response = await echo(post({ nome: "" }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: "validation_failed", fields: { nome: [expect.any(String)] } },
    });
  });

  it("responde 400 quando o corpo não é JSON", async () => {
    const response = await echo(post("{quebrado"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "malformed_body" } });
  });

  it("aceita acento e emoji, mesmo partidos entre pedaços do corpo", async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ nome: "João ✂️" }));
    const body = new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    expect(await (await echo(postStream(body))).json()).toEqual({ nome: "João ✂️" });
  });

  it("para de ler um corpo grande demais", async () => {
    let sent = 0;
    const endless = new ReadableStream({
      pull(controller) {
        sent += 10_000;
        controller.enqueue(new Uint8Array(10_000).fill(32));
      },
    });
    expect((await echo(postStream(endless))).status).toBe(413);
    expect(sent).toBeLessThan(200_000);
  });

  it.each([
    { origin: "https://site-malicioso.example", status: 403 },
    { origin: "null", status: 403 },
    { origin: "http://localhost:3000", status: 200 },
  ])("POST com Origin $origin responde $status", async ({ origin, status }) => {
    expect((await echo(post({ nome: "Ana" }, { origin }))).status).toBe(status);
  });

  it("usa o código e o status do erro de negócio", async () => {
    const response = await failing(new ForbiddenError())(new Request(ENDPOINT));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "forbidden" } });
  });

  it("informa quanto esperar quando o limite estoura", async () => {
    const response = await failing(new RateLimitedError(90))(new Request(ENDPOINT));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("90");
  });

  it("esconde o detalhe de um erro inesperado", async () => {
    const response = await failing(new Error("senha do banco: 123"))(new Request(ENDPOINT));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).toContain("internal_error");
    expect(text).not.toContain("senha do banco");
  });
});
