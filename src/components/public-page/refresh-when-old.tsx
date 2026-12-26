"use client";

import { useState } from "react";
import { usePoll } from "@/components/api/use-poll";
import { useSafeRefresh } from "@/components/api/use-safe-refresh";

const RETRY_MS = 15_000;

interface RefreshWhenOldProps {
  slug: string;
  /**
   * Por quanto tempo a página ainda vale. É uma duração, e não uma hora: o relógio do aparelho
   * pode estar errado, mas sabe contar quanto passou.
   */
  freshForMs: number;
}

/** Atualiza a página quando ela deixa de valer, mesmo com ninguém olhando. Use com `key`. */
export function RefreshWhenOld({ slug, freshForMs }: RefreshWhenOldProps) {
  const refresh = useSafeRefresh(`/api/public/${slug}`);
  const [isOld, setIsOld] = useState(false);
  usePoll(
    async () => {
      // Sem internet, continua velha: tenta de novo daqui a pouco.
      setIsOld(true);
      await refresh();
    },
    { everyMs: isOld ? RETRY_MS : freshForMs, inBackground: true },
  );
  return null;
}
