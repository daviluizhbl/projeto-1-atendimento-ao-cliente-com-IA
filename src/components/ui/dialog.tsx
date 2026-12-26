"use client";

import { cn } from "cn";
import { X } from "lucide-react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef } from "react";
import { Button } from "./button";

interface DialogProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}

/**
 * O `<dialog>` do navegador: ele prende o foco, cala o que ficou atrás e devolve o foco ao
 * fechar. Aberto enquanto estiver montado. No celular sobe do rodapé, perto do polegar.
 *
 * Tocar fora não fecha: em um formulário pela metade, seria perder o que já foi digitado.
 */
function Dialog({ title, onClose, children, className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shownTitle = useRef(title);
  const titleId = useId();

  /** Fechado sem ninguém pedir: a página saiu de cena, ou o navegador atendeu o segundo Esc. */
  const noteClosed = (dialog: HTMLDialogElement) => {
    if (!dialog.open && dialog.isConnected) onClose();
  };
  const noteHidden = useEffectEvent(noteClosed);

  // De layout: o foco só volta a quem abriu se o fechamento vier antes de o elemento sumir.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      dialog.close();
      // O Next guarda a página de onde se sai, e ao voltar o diálogo não pode reabrir sozinho. O
      // evento `close` só vem com o próximo quadro da tela: até lá, a pessoa já pode ter voltado.
      queueMicrotask(() => noteHidden(dialog));
    };
  }, []);

  // Outro título é outra etapa. O botão que levou a ela sumiu: sem isto, quem usa o teclado ou
  // um leitor de tela ficaria sem saber onde está.
  useEffect(() => {
    if (shownTitle.current === title) return;
    shownTitle.current = title;
    titleRef.current?.focus();
  }, [title]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // O React repassa também o Esc de um diálogo aberto por cima deste.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClose={({ currentTarget }) => noteClosed(currentTarget)}
      className={cn(
        // Pode ter sido aberto de dentro da barra do topo, onde o anel de foco é branco.
        "[--ring:var(--foreground)]",
        "m-auto max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-xl bg-background p-0 text-foreground shadow-[0_1.5rem_4rem_-1rem_oklch(0.25_0.035_262/0.5)] backdrop:bg-foreground/45 motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none motion-safe:starting:translate-y-6 motion-safe:starting:opacity-0",
        className,
      )}
    >
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b bg-background py-2 pr-2 pl-5">
        <h2
          ref={titleRef}
          id={titleId}
          tabIndex={-1}
          className="min-w-0 flex-1 text-lg font-bold text-balance"
        >
          {title}
        </h2>
        <Button variant="ghost" size="icon" aria-label="Fechar" onClick={onClose}>
          <X size={20} />
        </Button>
      </div>
      <div className="px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
    </dialog>
  );
}

export { Dialog };
