"use client";

import { useCallback, useEffect, useState } from "react";
import type * as z from "zod/mini";
import { callApi, type Answer } from "./call-api";

interface Loaded<Data> {
  url: string;
  attempt: number;
  answer: Answer<Data>;
}

/**
 * Busca `url` e busca de novo quando ela muda. Nulo: ainda não há o que buscar. O formato
 * precisa ser sempre o mesmo objeto, criado fora do componente.
 */
export function useApiData<Data>(url: string | null, schema: z.ZodMiniType<Data>) {
  const [loaded, setLoaded] = useState<Loaded<Data> | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    void callApi({ url, schema, signal }).then((answer) => {
      // A resposta de uma pergunta que já mudou não vale mais.
      if (!signal.aborted) setLoaded({ url, attempt, answer });
    });
    return () => controller.abort();
  }, [url, schema, attempt]);

  const isCurrent = loaded !== null && loaded.url === url && loaded.attempt === attempt;
  const retry = useCallback(() => setAttempt((last) => last + 1), []);
  return {
    data: isCurrent ? loaded.answer.data : undefined,
    failure: isCurrent ? loaded.answer.failure : undefined,
    isLoading: url !== null && !isCurrent,
    retry,
  };
}
