import { useEffect, useRef } from "react";

/**
 * O botão que a pessoa acabou de usar pode sair da tela com a resposta: o horário cancelado leva
 * o "Cancelar", e a conversa encerrada, o campo. O foco cairia no começo da página, e quem usa
 * teclado ou leitor de tela perderia o lugar. Aqui ele vai para `next`.
 *
 * O que devolve vai em quem envolve a região.
 */
export function useLostFocus(next: () => HTMLElement | null | undefined) {
  const last = useRef<Element | null>(null);

  // Sem lista de dependências: qualquer mudança na tela pode ter tirado o elemento. O React não
  // avisa com `onBlur` quando é ele mesmo quem o tira.
  useEffect(() => {
    const isLost = last.current !== null && !last.current.isConnected;
    if (isLost && document.activeElement === document.body) next()?.focus();
  });

  return {
    onFocus: ({ target }: React.FocusEvent) => {
      last.current = target;
    },
    onBlur: () => {
      last.current = null;
    },
  };
}
