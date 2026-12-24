import { describe, expect, it } from "vitest";
import { clientIp } from "./client-ip";

const forwarded = (value: string) => new Headers({ "x-forwarded-for": value });

describe("clientIp", () => {
  it.each([
    { chain: "203.0.113.7", proxies: 1, ip: "203.0.113.7" },
    { chain: "203.0.113.7, 10.0.0.2", proxies: 2, ip: "203.0.113.7" },
    // Menos saltos do que o configurado: fica com o mais antigo conhecido.
    { chain: "203.0.113.7", proxies: 2, ip: "203.0.113.7" },
  ])("lê $ip em '$chain' com $proxies proxy(s)", ({ chain, proxies, ip }) => {
    expect(clientIp(forwarded(chain), proxies)).toBe(ip);
  });

  it("ignora o endereço que o visitante tentou forjar no começo da lista", () => {
    expect(clientIp(forwarded("1.1.1.1, 203.0.113.7"), 1)).toBe("203.0.113.7");
  });

  it("sem o cabeçalho, todos caem no mesmo balde em vez de ficar sem limite", () => {
    expect(clientIp(new Headers(), 1)).toBe("unknown");
  });
});
