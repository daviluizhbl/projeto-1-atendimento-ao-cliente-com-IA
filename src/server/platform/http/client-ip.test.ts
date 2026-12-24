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

  it.each([
    { address: "2001:db8:1:2:aaaa::1", network: "2001:db8:1:2::/64" },
    { address: "2001:db8:1:2:bbbb:cccc:dddd:eeee", network: "2001:db8:1:2::/64" },
    { address: "2001:0DB8:0001:0002::9", network: "2001:db8:1:2::/64" },
    { address: "2001:db8::1", network: "2001:db8:0:0::/64" },
    { address: "::1", network: "0:0:0:0::/64" },
    { address: "::ffff:203.0.113.7", network: "203.0.113.7" },
    // Alguns proxies anexam a porta, que muda a cada conexão.
    { address: "203.0.113.7:51234", network: "203.0.113.7" },
    { address: "[2001:db8:1:2::9]:51234", network: "2001:db8:1:2::/64" },
    { address: "[2001:db8:1:2::9]", network: "2001:db8:1:2::/64" },
  ])("trata $address como $network", ({ address, network }) => {
    expect(clientIp(forwarded(address), 1)).toBe(network);
  });

  it("sem o cabeçalho, todos caem no mesmo balde em vez de ficar sem limite", () => {
    expect(clientIp(new Headers(), 1)).toBe("unknown");
  });
});
