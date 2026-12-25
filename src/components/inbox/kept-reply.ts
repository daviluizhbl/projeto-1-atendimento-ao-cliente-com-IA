"use client";

import { useCallback, useSyncExternalStore } from "react";

// O que se escrevia e não saiu fica na aba, e não só na tela: sobrevive a abrir outra conversa, a
// uma recarga e à sessão que termina. Sair do painel apaga.

const PREFIX = "agendaia-resposta:";

const texts = new Map<string, string | null>();
const listeners = new Set<() => void>();

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};

/** O navegador pode recusar o armazenamento: aí o texto dura só enquanto a página durar. */
function attempt<Result>(work: () => Result): Result | null {
  try {
    return work();
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  const known = texts.get(key);
  if (known !== undefined) return known;
  const stored = attempt(() => sessionStorage.getItem(key));
  texts.set(key, stored);
  return stored;
}

function write(key: string, text: string | null): void {
  texts.set(key, text);
  attempt(() =>
    text === null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, text),
  );
  for (const notify of listeners) notify();
}

/** Nulo: ninguém mexeu no campo. */
export function useKeptReply(memberId: string, conversationId: string) {
  const key = `${PREFIX}${memberId}:${conversationId}`;
  const typed = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const keep = useCallback((text: string | null) => write(key, text), [key]);
  /** Foi enviado. O que se escreveu enquanto isso continua no campo. */
  const forget = useCallback(
    (sent: string) => {
      if (read(key) === sent) write(key, null);
    },
    [key],
  );
  return { typed, keep, forget };
}

export function forgetReplies(): void {
  texts.clear();
  attempt(() => {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PREFIX)) sessionStorage.removeItem(key);
    }
  });
}
