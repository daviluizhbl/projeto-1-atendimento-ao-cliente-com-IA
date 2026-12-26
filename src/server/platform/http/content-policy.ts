import { getEnv } from "@/server/platform/config/env";

export const POLICY_HEADER = "content-security-policy";

/**
 * O que a página pode carregar e de onde. Script só roda se o servidor o marcou com o `nonce`
 * desta visita, ou se um desses o carregou: o que alguém conseguir enfiar no HTML não roda.
 */
export function contentPolicy(nonce: string): string {
  // Em desenvolvimento, o React usa eval, e a janela de erros do Next traz o próprio estilo.
  const isDev = getEnv().NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self'${isDev ? " 'unsafe-inline'" : ""}`,
    // As posições no quadro da agenda são atributos `style`, que não executam nada.
    "style-src-attr 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
