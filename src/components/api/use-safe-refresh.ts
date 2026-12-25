"use client";

import { useRouter } from "next/navigation";
import { startTransition, useCallback } from "react";
import { callApi } from "./call-api";
import { refreshPage } from "./version";

/**
 * Atualiza a página sem que ninguém tenha pedido.
 *
 * Antes, uma pergunta curta a `probe`. Se a atualização falha, o Next troca a página inteira pela
 * do navegador, e o que a pessoa digitava vai junto: sem resposta boa, a página fica como está.
 */
export function useSafeRefresh(probe: string): () => Promise<void> {
  const router = useRouter();
  return useCallback(async () => {
    const { failure } = await callApi({ url: probe });
    if (!failure) startTransition(() => refreshPage(router));
  }, [probe, router]);
}
