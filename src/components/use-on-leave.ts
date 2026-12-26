import { useEffect, useEffectEvent } from "react";

/**
 * Roda quando a pessoa sai da página. O Next a guarda montada e escondida, com tudo o que estava
 * nela: sem isto, quem volta encontra como se valesse o que era de outra hora, ou de outra pessoa.
 */
export function useOnLeave(run: () => void): void {
  const latest = useEffectEvent(run);
  useEffect(() => () => latest(), []);
}
