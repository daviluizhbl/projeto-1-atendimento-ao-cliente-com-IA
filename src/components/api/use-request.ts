"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, useTransition } from "react";
import type * as z from "zod/mini";
import { callApi, type Answer, type ApiRequest, type Failure } from "./call-api";

const INCOMPLETE = "Confira os campos destacados.";

export interface Problem {
  failure: Failure;
  /** Muda a cada resposta: o leitor de tela lê de novo um erro repetido. */
  attempt: number;
}

interface Change<Data> extends ApiRequest {
  schema?: z.ZodMiniType<Data>;
  /** Roda junto com a página, que se atualiza. */
  onDone?: (data: Data) => void;
  /** Para o que a tela sabe resolver melhor que uma mensagem. Verdadeiro: não mostra erro. */
  onFailure?: (failure: Failure) => boolean;
}

/**
 * Um pedido que muda alguma coisa. Enquanto corre, outro clique não manda nada; se falhar,
 * mandar de novo o mesmo pedido leva a mesma chave, e o servidor não o atende duas vezes.
 */
export function useRequest({ refreshes = true }: { refreshes?: boolean } = {}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [problem, setProblem] = useState<Problem | null>(null);
  const intent = useRef<{ content: string; key: string } | null>(null);
  const isBusy = useRef(false);

  const send = useCallback(
    <Data = null>({ schema, onDone, onFailure, ...request }: Change<Data>): void => {
      if (isBusy.current) return;
      isBusy.current = true;
      startTransition(async () => {
        const content = JSON.stringify(request);
        if (intent.current?.content !== content) {
          intent.current = { content, key: crypto.randomUUID() };
        }
        const { key } = intent.current;
        const answer = (await (schema
          ? callApi({ ...request, key, schema })
          : callApi({ ...request, key }))) as Answer<Data>;
        isBusy.current = false;
        startTransition(() => {
          if (answer.failure) {
            const { failure } = answer;
            // O estado de agora chega junto com o recado.
            if (refreshes && failure.isConflict) router.refresh();
            const isHandled = onFailure?.(failure) ?? false;
            setProblem((last) =>
              isHandled ? null : { failure, attempt: (last?.attempt ?? 0) + 1 },
            );
            return;
          }
          // Atendido: o próximo clique, mesmo igual, é outro pedido.
          intent.current = null;
          setProblem(null);
          if (refreshes) router.refresh();
          onDone?.(answer.data);
        });
      });
    },
    [refreshes, router],
  );

  /** O que a tela percebe sem perguntar ao servidor, no mesmo lugar dos erros dele. */
  const refuse = useCallback((fields: Failure["fields"]) => {
    const failure = {
      code: "incomplete",
      message: INCOMPLETE,
      fields,
      details: null,
      isConflict: false,
    };
    setProblem((last) => ({ failure, attempt: (last?.attempt ?? 0) + 1 }));
  }, []);
  const forget = useCallback(() => setProblem(null), []);
  return { send, isPending, problem, refuse, forget };
}

export type Request = ReturnType<typeof useRequest>;
