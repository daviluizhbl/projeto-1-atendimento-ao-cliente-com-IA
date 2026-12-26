import { useCallback, useEffect, useRef } from "react";

/**
 * Se a pessoa ainda está onde fez o pedido. Com a internet lenta, a resposta pode chegar depois de
 * ela fechar o diálogo ou ir para outra página, que o Next guarda montada e escondida.
 */
export function useIsHere(): () => boolean {
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  return useCallback(() => isHere.current, []);
}
