import { randomBytes, randomUUID } from "node:crypto";
import { POST as login } from "@/app/api/auth/login/route";
import type { RouteHandler } from "@/server/platform/http/route";
import { PASSWORD } from "./fixtures";

/** Endereço só deste teste, para que os limites de um não afetem o outro. */
export const uniqueIp = (): string =>
  `2001:db8:${randomBytes(4).toString("hex").match(/.{4}/g)?.join(":")}::1`;

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RequestOptions {
  body?: unknown;
  query?: Record<string, string>;
  cookie?: string;
  ip?: string;
  headers?: Record<string, string>;
}

export function request(method: Method, options: RequestOptions = {}): Request {
  const { body, query = {}, cookie, ip = uniqueIp(), headers } = options;
  return new Request(`http://localhost:3000/api?${new URLSearchParams(query)}`, {
    method,
    headers: {
      "x-forwarded-for": ip,
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(cookie !== undefined && { cookie }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

interface CallOptions extends RequestOptions {
  /** Os trechos variáveis do caminho. */
  params?: Record<string, string>;
  /** Idempotency-Key. Sem valor, é um pedido novo. */
  key?: string;
}

/** Chama a rota como o Next chamaria e devolve a resposta já lida. */
export async function call(route: RouteHandler, method: Method, options: CallOptions = {}) {
  const { params = {}, key = randomUUID(), headers, ...rest } = options;
  const sent = request(method, { ...rest, headers: { "idempotency-key": key, ...headers } });
  const response = await route(sent, { params: Promise.resolve(params) });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: text ? JSON.parse(text) : null,
  };
}

export const attemptLogin = (email: string, password: string, ip?: string): Promise<Response> =>
  login(request("POST", { body: { email, password }, ip }));

/** Entra e devolve o cookie, no formato em que o navegador o reenvia. */
export async function sessionCookieFor(email: string, password = PASSWORD): Promise<string> {
  const response = await attemptLogin(email, password);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error(`Login recusado com ${response.status}.`);
  return cookie;
}
