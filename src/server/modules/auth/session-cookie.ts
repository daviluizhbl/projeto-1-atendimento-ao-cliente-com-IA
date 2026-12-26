import { cookieName, readCookie, serializeCookie } from "@/server/platform/http/cookies";
import { closeSession, SESSION_MAX_AGE_MS } from "./sessions";

const NAME = "agendaia_session";

export const sessionCookieName = (): string => cookieName(NAME);

export const sessionCookie = (token: string): string =>
  serializeCookie(NAME, token, Math.floor(SESSION_MAX_AGE_MS / 1000));

export const expiredSessionCookie = (): string => serializeCookie(NAME, "", 0);

export const readSessionToken = (headers: Headers): string | undefined => readCookie(headers, NAME);

/**
 * Os cabeçalhos que põem neste navegador quem acabou de entrar. O cookie antigo vai ser
 * substituído: sem encerrar aqui a sessão dele, ela valeria até vencer.
 */
export async function signInHere(request: Request, token: string): Promise<HeadersInit> {
  const previous = readSessionToken(request.headers);
  if (previous) await closeSession(previous);
  return { "set-cookie": sessionCookie(token) };
}
