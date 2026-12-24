import { randomBytes } from "node:crypto";
import { POST as login } from "@/app/api/auth/login/route";
import { PASSWORD } from "./fixtures";

/** Endereço só deste teste, para que os limites de um não afetem o outro. */
export const uniqueIp = (): string =>
  `2001:db8:${randomBytes(4).toString("hex").match(/.{4}/g)?.join(":")}::1`;

interface RequestOptions {
  body?: unknown;
  cookie?: string;
  ip?: string;
  headers?: Record<string, string>;
}

export function request(method: "GET" | "POST", options: RequestOptions = {}): Request {
  const { body, cookie, ip = uniqueIp(), headers } = options;
  return new Request("http://localhost:3000/api", {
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

export const attemptLogin = (email: string, password: string, ip?: string): Promise<Response> =>
  login(request("POST", { body: { email, password }, ip }));

/** Entra e devolve o cookie, no formato em que o navegador o reenvia. */
export async function sessionCookieFor(email: string): Promise<string> {
  const response = await attemptLogin(email, PASSWORD);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error(`Login recusado com ${response.status}.`);
  return cookie;
}
