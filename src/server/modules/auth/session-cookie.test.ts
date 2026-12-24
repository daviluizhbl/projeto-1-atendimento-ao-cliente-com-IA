import { afterEach, describe, expect, it, vi } from "vitest";

/** O ambiente é lido uma vez por processo: recarrega os módulos com outro APP_URL. */
async function withAppUrl(url: string) {
  vi.resetModules();
  vi.stubEnv("APP_URL", url);
  return import("./session-cookie");
}

describe("cookie de sessão", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("com https só viaja cifrado e não aceita ser plantado por um subdomínio", async () => {
    const { sessionCookie, expiredSessionCookie } = await withAppUrl("https://app.exemplo.com");
    // O navegador só aceita __Host- com Secure, Path=/ e sem Domain.
    for (const cookie of [sessionCookie("abc"), expiredSessionCookie()]) {
      expect(cookie).toMatch(/^__Host-agendaia_session=/);
      expect(cookie).toContain("; Secure");
      expect(cookie).toContain("; HttpOnly");
      expect(cookie).toContain("; Path=/;");
      expect(cookie).not.toContain("Domain");
    }
  });

  it("em http local dispensa os dois, que o navegador recusaria", async () => {
    const { sessionCookie } = await withAppUrl("http://localhost:3000");
    expect(sessionCookie("abc")).toMatch(/^agendaia_session=abc; /);
    expect(sessionCookie("abc")).not.toContain("Secure");
  });

  it("lê o próprio cookie no meio de outros, e só ele", async () => {
    const { readSessionToken } = await withAppUrl("https://app.exemplo.com");
    const read = (cookie: string) => readSessionToken(new Headers({ cookie }));
    expect(read("tema=escuro; __Host-agendaia_session=abc; outro=1")).toBe("abc");
    expect(read("agendaia_session=plantado")).toBeUndefined();
  });
});
