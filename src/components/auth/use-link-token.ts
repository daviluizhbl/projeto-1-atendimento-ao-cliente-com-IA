"use client";

import { useSyncExternalStore } from "react";

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

/**
 * O segredo que o link do e-mail traz depois do #, trecho que o navegador não manda ao servidor.
 * Nulo enquanto a página não está no navegador; vazio se o link veio cortado.
 */
export const useLinkToken = (): string | null =>
  useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => null,
  );
