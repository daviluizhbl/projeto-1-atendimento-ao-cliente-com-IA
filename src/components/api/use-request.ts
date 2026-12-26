"use client";

import { useRouter } from "next/navigation";
import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import type * as z from "zod/mini";
import { useAnnounce } from "@/components/notices";
import { useIsHere } from "@/components/use-is-here";
import { callApi, type Answer, type ApiRequest, type Failure } from "./call-api";
import { isOutdated, noteSending, refreshPage } from "./version";

const INCOMPLETE = "Confira os campos destacados.";
const UNSAVED = "A última mudança não foi salva.";

/** Longe do formulário, "confira os campos" não diz nada: vale o problema do primeiro deles. */
const reasonOf = ({ fields, message }: Failure): string => Object.values(fields)[0] ?? message;

/** `randomUUID` só existe em endereço seguro, e falta em quem testa pelo IP da rede local. */
const newKey = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export interface Problem {
  failure: Failure;
  /** Muda a cada resposta: o leitor de tela lê de novo um erro repetido. */
  attempt: number;
}

interface Change<Data> extends ApiRequest {
  schema?: z.ZodMiniType<Data>;
  /** O que faz deste pedido o mesmo de antes, quando não é ele inteiro. */
  sameAs?: unknown;
  /** Qual dos botões da tela foi tocado, se há mais de um: ver `progressOf`. */
  action?: string;
  /** Roda junto com a página, que se atualiza. */
  onDone?: (data: Data) => void;
  /** Para o que a tela sabe resolver melhor que uma mensagem. Verdadeiro: não mostra erro. */
  onFailure?: (failure: Failure) => boolean;
  /** Como o aviso começa, se falhar depois de a pessoa sair de onde o erro apareceria. */
  failureNotice?: string;
}

/**
 * Um pedido que muda alguma coisa. Enquanto corre, outro clique não manda nada; se falhar,
 * mandar de novo o mesmo pedido leva a mesma chave, e o servidor não o atende duas vezes.
 */
export function useRequest({ refreshes = true }: { refreshes?: boolean } = {}) {
  const router = useRouter();
  const announce = useAnnounce();
  const isHere = useIsHere();
  const [isPending, setIsPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const intent = useRef<{ content: string; key: string } | null>(null);
  const [lastAction, setLastAction] = useState<string>();
  const isBusy = useRef(false);
  const isLeftToRefresh = useRef(false);

  const refreshIfLeft = useCallback(() => {
    if (!isLeftToRefresh.current) return;
    isLeftToRefresh.current = false;
    refreshPage(router);
  }, [router]);

  useEffect(() => {
    if (isPending) return;
    // Só com a tela já em dia. Antes disso, um atalho do teclado mandaria outra vez o que
    // continua no campo, e com chave nova: seria mesmo outro pedido.
    isBusy.current = false;
    refreshIfLeft();
  }, [isPending, refreshIfLeft]);
  // O diálogo que mandou o pedido costuma fechar com a resposta: a página se atualiza sem ele.
  useEffect(() => refreshIfLeft, [refreshIfLeft]);

  const refresh = useCallback(() => {
    // A página vai ser trocada inteira. Antes, ela mostra o que o pedido fez: quem ficou de fora de
    // uma mudança, por exemplo, só esta resposta diz.
    if (isOutdated() && isHere()) isLeftToRefresh.current = true;
    else refreshPage(router);
  }, [router, isHere]);

  /** Devolve se foi: enquanto um corre, o outro não sai. */
  const send = useCallback(
    <Data = null>({
      schema,
      sameAs,
      action,
      onDone,
      onFailure,
      failureNotice = UNSAVED,
      ...request
    }: Change<Data>): boolean => {
      if (isBusy.current) return false;
      isBusy.current = true;
      setLastAction(action);
      setIsPending(true);
      const content = JSON.stringify(sameAs ?? request);
      if (intent.current?.content !== content) intent.current = { content, key: newKey() };
      const { key } = intent.current;

      const settle = ({ data, failure }: Answer<Data>) => {
        setIsPending(false);
        if (failure) {
          // O estado de agora chega junto com o recado.
          if (refreshes && failure.isConflict) refresh();
          const isHandled = onFailure?.(failure) ?? false;
          if (!isHere()) {
            return announce(`${failureNotice} ${reasonOf(failure)}`, { stays: true });
          }
          return setProblem((last) =>
            isHandled ? null : { failure, attempt: (last?.attempt ?? 0) + 1 },
          );
        }
        // Atendido: o próximo clique, mesmo igual, é outro pedido.
        intent.current = null;
        setProblem(null);
        if (refreshes) refresh();
        onDone?.(data);
      };
      const arrived = noteSending();
      const answer = (
        schema ? callApi({ ...request, key, schema }) : callApi({ ...request, key })
      ) as Promise<Answer<Data>>;
      // A transição começa só com a resposta, e leva a página atualizada junto. Se a espera ficasse
      // dentro dela, o React seguraria todos os links da tela até a internet responder.
      void answer.then((received) => {
        arrived();
        startTransition(() => settle(received));
      });
      return true;
    },
    [refreshes, refresh, isHere, announce],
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
  /**
   * Para `PendingButton`: só o que foi tocado diz que está trabalhando. Os outros esperam. Sem
   * nome, é o botão principal da tela.
   */
  const progressOf = (action?: string) => ({
    pending: isPending && lastAction === action,
    waiting: isPending && lastAction !== action,
  });
  return { send, isPending, progressOf, problem, refuse, forget };
}

export type Request = ReturnType<typeof useRequest>;
