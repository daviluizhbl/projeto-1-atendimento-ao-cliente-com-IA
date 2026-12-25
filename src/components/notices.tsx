"use client";

import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const SHOWN_MS = 6_000;

const NoticeContext = createContext<(text: string) => void>(() => {});

/** Diz que algo deu certo: "Serviço salvo.". O que deu errado fica junto de onde aconteceu. */
export const useAnnounce = () => useContext(NoticeContext);

/** Um aviso por vez, embaixo, sem tomar o lugar de nada. Some sozinho. */
export function NoticeProvider({ children }: { children: React.ReactNode }) {
  const [notice, setNotice] = useState<{ text: string; count: number } | null>(null);
  const announce = useCallback(
    (text: string) => setNotice((last) => ({ text, count: (last?.count ?? 0) + 1 })),
    [],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <NoticeContext value={announce}>
      {children}
      {/* Sempre na página: o leitor de tela só anuncia mudança em região que já existia. */}
      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-4 lg:bottom-6"
      >
        {notice && (
          <p
            key={notice.count}
            className="pointer-events-auto flex max-w-prose items-center gap-1 rounded-lg bg-primary py-1 pr-1 pl-4 text-primary-foreground shadow-[0_0.75rem_2rem_-0.5rem_oklch(0.25_0.035_262/0.55)] [--ring:var(--primary-foreground)] motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:starting:translate-y-2 motion-safe:starting:opacity-0"
          >
            <span className="py-1.5 text-pretty wrap-anywhere">{notice.text}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Fechar aviso"
              onClick={() => setNotice(null)}
            >
              <X size={18} />
            </Button>
          </p>
        )}
      </div>
    </NoticeContext>
  );
}
