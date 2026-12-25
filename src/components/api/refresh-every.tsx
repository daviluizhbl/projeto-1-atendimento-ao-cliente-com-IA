"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { usePoll } from "./use-poll";

/** Mantém a página em dia: outra pessoa, o robô ou um cliente podem ter mudado algo. */
export function RefreshEvery({ seconds }: { seconds: number }) {
  const router = useRouter();
  usePoll(() => startTransition(() => router.refresh()), { everyMs: seconds * 1000 });
  return null;
}
