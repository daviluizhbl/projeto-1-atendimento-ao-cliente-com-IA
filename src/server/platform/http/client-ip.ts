import { isIPv6 } from "node:net";

/**
 * De onde vem o visitante, para limitar tentativas: o IPv4 ou, em IPv6, o bloco /64.
 *
 * Cada proxy anexa ao fim de x-forwarded-for o endereço de quem falou com ele. O começo
 * da lista é escrito pelo próprio visitante e não vale nada: só contam as últimas
 * posições, uma por proxy confiável.
 */
export function clientIp(headers: Headers, trustedProxyCount: number): string {
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean);
  return network(withoutPort(chain.at(-trustedProxyCount) ?? chain[0] ?? "unknown"));
}

/** Há proxy que anexa a porta, que muda a cada conexão: "1.2.3.4:5678" ou "[2001:db8::1]:443". */
const withoutPort = (address: string): string =>
  /^\[(.+)\](?::\d+)?$/.exec(address)?.[1] ?? /^([\d.]+):\d+$/.exec(address)?.[1] ?? address;

/**
 * Uma conexão IPv6 recebe um bloco /64 inteiro. Contar por endereço deixaria o visitante
 * trocar de IP a cada tentativa e nunca chegar ao limite.
 */
function network(address: string): string {
  if (!isIPv6(address)) return address;

  const ipv4 = /^::ffff:([\d.]+)$/i.exec(address)?.[1];
  if (ipv4) return ipv4;

  // "::" vale tantos grupos zerados quantos faltarem para oito.
  const [left = [], right = []] = address
    .split("::")
    .map((side) => side.split(":").filter(Boolean));
  const zeros = Array<string>(8 - left.length - right.length).fill("0");
  const prefix = [...left, ...zeros, ...right].slice(0, 4);
  return `${prefix.map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}
