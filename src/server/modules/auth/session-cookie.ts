import { getEnv } from "@/server/platform/config/env";
import { SESSION_MAX_AGE_MS } from "./sessions";

const isHttps = (): boolean => getEnv().APP_URL.startsWith("https:");

/**
 * Com https, o prefixo __Host- faz o navegador recusar um cookie de mesmo nome plantado
 * por um subdomínio. Em http local ele não é aceito.
 */
export const sessionCookieName = (): string =>
  isHttps() ? "__Host-agendaia_session" : "agendaia_session";

export const sessionCookie = (token: string): string =>
  serialize(token, Math.floor(SESSION_MAX_AGE_MS / 1000));

export const expiredSessionCookie = (): string => serialize("", 0);

function serialize(value: string, maxAgeSeconds: number): string {
  const attributes = ["Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (isHttps()) attributes.push("Secure");
  return [`${sessionCookieName()}=${value}`, ...attributes].join("; ");
}

export function readSessionToken(headers: Headers): string | undefined {
  const prefix = `${sessionCookieName()}=`;
  return (headers.get("cookie") ?? "")
    .split("; ")
    .find((pair) => pair.startsWith(prefix))
    ?.slice(prefix.length);
}
