import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export interface ReceivedRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export type StubServer = Awaited<ReturnType<typeof startStubServer>>;

/**
 * Faz o papel da Meta ou do provedor de IA, por HTTP de verdade: o que sai do adapter é o que
 * chega aqui. Responde na ordem de `reply`; sem resposta marcada, 500. Um corpo `{ cut }` diz
 * que é JSON e termina no meio.
 */
export async function startStubServer() {
  const requests: ReceivedRequest[] = [];
  let replies: ({ status: number; body: unknown } | "hang" | "stall")[] = [];

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      requests.push({
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
        body: JSON.parse(Buffer.concat(chunks).toString() || "null"),
      });
      const reply = replies.shift() ?? { status: 500, body: "sem resposta marcada" };
      if (reply === "hang") return;
      if (reply === "stall") {
        response.writeHead(200, { "content-type": "application/json" });
        response.write('{"id":');
        return;
      }
      const { status, body } = reply;
      const isText = typeof body === "string";
      const isCut = typeof body === "object" && body !== null && "cut" in body;
      response.writeHead(status, { "content-type": isText ? "text/html" : "application/json" });
      response.end(isText ? body : isCut ? body.cut : JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    reply: (status: number, body: unknown) => void replies.push({ status, body }),
    /** Recebe o pedido e nunca responde. */
    hang: () => void replies.push("hang"),
    /** Começa a responder e para no meio. */
    stall: () => void replies.push("stall"),
    reset: () => {
      requests.length = 0;
      replies = [];
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
