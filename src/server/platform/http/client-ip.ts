/**
 * IP do visitante, para limitar tentativas.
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
  return chain.at(-trustedProxyCount) ?? chain[0] ?? "unknown";
}
