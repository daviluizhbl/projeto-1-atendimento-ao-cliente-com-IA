import { getEnv } from "../config/env";

const isHttps = (): boolean => getEnv().APP_URL.startsWith("https:");

/**
 * Com https, o prefixo __Host- faz o navegador recusar um cookie de mesmo nome plantado
 * por um subdomínio. Em http local ele não é aceito.
 */
export const cookieName = (name: string): string => (isHttps() ? `__Host-${name}` : name);

/** Cookie que JavaScript não lê. Com `maxAgeSeconds` zero, o navegador o apaga. */
export function serializeCookie(name: string, value: string, maxAgeSeconds: number): string {
  const attributes = ["Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (isHttps()) attributes.push("Secure");
  return [`${cookieName(name)}=${value}`, ...attributes].join("; ");
}

export function readCookie(headers: Headers, name: string): string | undefined {
  const prefix = `${cookieName(name)}=`;
  return (headers.get("cookie") ?? "")
    .split("; ")
    .find((pair) => pair.startsWith(prefix))
    ?.slice(prefix.length);
}
