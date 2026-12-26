import { useState } from "react";

/**
 * Qual diálogo está aberto na tela, e sobre o quê. Cada abertura é um objeto novo, e `close` fecha
 * só a que estava na tela quando foi criado: um pedido que termina depois de fechado não leva
 * junto o diálogo que a pessoa abriu em seguida.
 */
export function useDialog<Content extends object>() {
  const [current, setCurrent] = useState<Content | null>(null);
  const close = () => setCurrent((shown) => (shown === current ? null : shown));
  return { current, open: setCurrent as (content: Content) => void, close };
}
