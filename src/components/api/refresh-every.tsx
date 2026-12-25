"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { callApi } from "./call-api";
import { usePoll } from "./use-poll";

/**
 * Mantém a página em dia: outra pessoa, o robô ou um cliente podem ter mudado algo.
 *
 * Antes, uma pergunta curta. Se a atualização falha, o Next troca a página inteira pela do
 * navegador, e o que a pessoa digitava vai junto: sem resposta boa, a página fica como está.
 */
export function RefreshEvery({ seconds }: { seconds: number }) {
  const router = useRouter();
  usePoll(
    async () => {
      const { failure } = await callApi({ url: "/api/auth/me" });
      if (!failure) startTransition(() => router.refresh());
    },
    { everyMs: seconds * 1000 },
  );
  return null;
}
