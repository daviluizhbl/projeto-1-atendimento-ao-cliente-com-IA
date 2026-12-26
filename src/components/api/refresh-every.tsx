"use client";

import { usePoll } from "./use-poll";
import { useSafeRefresh } from "./use-safe-refresh";

/** Mantém a página do painel em dia: outra pessoa, o robô ou um cliente podem ter mudado algo. */
export function RefreshEvery({ seconds }: { seconds: number }) {
  usePoll(useSafeRefresh("/api/auth/me"), { everyMs: seconds * 1000 });
  return null;
}
