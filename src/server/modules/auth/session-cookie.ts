import { cookieName, readCookie, serializeCookie } from "@/server/platform/http/cookies";
import { SESSION_MAX_AGE_MS } from "./sessions";

const NAME = "agendaia_session";

export const sessionCookieName = (): string => cookieName(NAME);

export const sessionCookie = (token: string): string =>
  serializeCookie(NAME, token, Math.floor(SESSION_MAX_AGE_MS / 1000));

export const expiredSessionCookie = (): string => serializeCookie(NAME, "", 0);

export const readSessionToken = (headers: Headers): string | undefined => readCookie(headers, NAME);
