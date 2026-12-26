import { randomUUID } from "node:crypto";
import type { NextConfig } from "next";

// Falta aqui a política de conteúdo (CSP): ela muda a cada visita e fica em src/proxy.ts.
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  // O navegador ignora este cabeçalho em http, então ele não atrapalha o ambiente local.
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

// O build roda em mais de um processo, e todos leem este arquivo: o número é o do primeiro. Quem faz
// mais de um build da mesma versão define o seu, igual em todos.
const APP_VERSION = (process.env.APP_VERSION ??= randomUUID());

const nextConfig: NextConfig = {
  env: { APP_VERSION },
  // Uma pasta com o servidor e só o que ele usa. scripts/package-build.ts põe o worker ao lado.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  typedRoutes: true,
  poweredByHeader: false,
  // As regras para agentes ficam em CLAUDE.md; sem estas duas, `next dev` cria um AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  headers: async () => [
    {
      source: "/:path*",
      headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({ key, value })),
    },
  ],
  redirects: async () => [{ source: "/", destination: "/painel", permanent: false }],
};

export default nextConfig;
