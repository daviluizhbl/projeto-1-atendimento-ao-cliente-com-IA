"use client";

import { useEffect, useRef, useTransition } from "react";
import { PendingButton } from "@/components/pending-button";
import { StandalonePage } from "@/components/standalone-page";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  const [isRetrying, startRetry] = useTransition();
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Esta tela toma o lugar da página inteira: sem levar o foco, o leitor de tela não avisa.
  useEffect(() => titleRef.current?.focus(), []);

  return (
    <StandalonePage>
      <title>Erro · AgendaIA</title>
      <h1 ref={titleRef} tabIndex={-1} className="text-2xl font-bold outline-none">
        Não foi possível abrir esta página
      </h1>
      <p className="mt-2 mb-6">O problema é do nosso lado. Tente de novo em alguns instantes.</p>
      <PendingButton
        pending={isRetrying}
        pendingLabel="Tentando…"
        onClick={() => startRetry(retry)}
      >
        Tentar de novo
      </PendingButton>
    </StandalonePage>
  );
}
