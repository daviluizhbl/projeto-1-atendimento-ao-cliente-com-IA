import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { Suspense } from "react";
import "./globals.css";

// Do pacote npm: next/font/google baixaria a fonte da rede a cada build.
const asap = localFont({
  src: "../../node_modules/@fontsource-variable/asap/files/asap-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-asap",
});

export const metadata: Metadata = {
  title: { template: "%s · AgendaIA", default: "AgendaIA" },
};

// A barra do navegador no celular continua a barra do topo da página (--primary).
export const viewport: Viewport = { themeColor: "#182233" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Document>{children}</Document>
    </Suspense>
  );
}

/**
 * O HTML nasce a cada visita, e nunca no build: a política de conteúdo (proxy.ts) só deixa rodar
 * script marcado com o código daquela visita. A troca de telas não passa por aqui, e o que o Next
 * deixa pronto para ela no build continua valendo.
 */
async function Document({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="pt-BR" className={asap.variable}>
      <body>{children}</body>
    </html>
  );
}
