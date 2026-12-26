"use client";

import { useCallback, useSyncExternalStore } from "react";
import { tabStorage } from "@/components/tab-storage";

// O que se escrevia e não saiu fica na aba, e não só na tela: sobrevive a abrir outra conversa, a
// uma recarga e à sessão que termina. Sair do painel apaga.

const PREFIX = "agendaia-resposta:";

const texts = new Map<string, string | null>();
/** Só na memória: depois de recarregar, a página já mostra se a mensagem chegou. */
const sending = new Set<string>();
const listeners = new Set<() => void>();

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};

function read(key: string): string | null {
  const known = texts.get(key);
  if (known !== undefined) return known;
  const stored = tabStorage.read(key);
  texts.set(key, stored);
  return stored;
}

const tell = () => listeners.forEach((notify) => notify());

function write(key: string, text: string | null): void {
  texts.set(key, text);
  tabStorage.write(key, text);
  tell();
}

const useKept = (key: string): string | null =>
  useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );

export function useKeptReply(memberId: string, conversationId: string) {
  const key = `${PREFIX}${memberId}:${conversationId}`;
  const spentKey = `${key}:sugestao`;
  /** Nulo: ninguém mexeu no campo. */
  const typed = useKept(key);
  /** A sugestão da IA que já foi enviada ou dispensada. A próxima é outra, e aparece. */
  const spentId = useKept(spentKey);
  /** A caminho, mesmo que a pessoa tenha aberto outra conversa e voltado a esta. */
  const isSending = useSyncExternalStore(
    subscribe,
    () => sending.has(key),
    () => false,
  );
  const setSending = useCallback(
    (isOn: boolean) => {
      if (isOn) sending.add(key);
      else sending.delete(key);
      tell();
    },
    [key],
  );
  const keep = useCallback((text: string | null) => write(key, text), [key]);
  const spend = useCallback((id: string) => write(spentKey, id), [spentKey]);
  /** Foi enviado. O que se escreveu enquanto isso continua no campo. */
  const forget = useCallback(
    (sent: string) => {
      if (read(key) === sent) write(key, null);
    },
    [key],
  );
  return { typed, spentId, isSending, setSending, keep, spend, forget };
}

export function forgetReplies(): void {
  texts.clear();
  tabStorage.forget(PREFIX);
}
