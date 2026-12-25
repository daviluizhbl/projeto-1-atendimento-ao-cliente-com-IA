"use client";

import { useEffect, useEffectEvent, useRef } from "react";

const CHECK_MS = 1_000;

interface PollOptions {
  everyMs: number;
  /**
   * Continua com a aba escondida ou um diálogo na frente, para o que precisa chamar a pessoa de
   * volta.
   */
  inBackground?: boolean;
}

const isInFront = (): boolean =>
  document.visibilityState === "visible" && document.querySelector("dialog[open]") === null;

/**
 * Repete de tempos em tempos, e na hora em que a pessoa volta para a aba ou para a página, se
 * já passou do tempo. Uma vez só começa depois de a outra terminar.
 */
export function usePoll(
  work: () => Promise<void>,
  { everyMs, inBackground = false }: PollOptions,
): void {
  const run = useEffectEvent(work);
  // O Next guarda a página de onde se sai: ao voltar, a conta segue de onde estava.
  const lastRun = useRef<number | null>(null);
  const isRunning = useRef(false);

  useEffect(() => {
    lastRun.current ??= Date.now();
    const tick = () => {
      if (isRunning.current || !(inBackground || isInFront())) return;
      if (Date.now() - (lastRun.current ?? 0) < everyMs) return;
      lastRun.current = Date.now();
      isRunning.current = true;
      void run().finally(() => {
        isRunning.current = false;
      });
    };
    tick();
    const timer = setInterval(tick, CHECK_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [everyMs, inBackground]);
}
