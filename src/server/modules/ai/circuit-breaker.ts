const FAILURES_TO_OPEN = 5;
const REST_MS = 60_000;

/**
 * Depois de falhas seguidas, para de chamar o provedor por um minuto: enquanto ele está fora,
 * cada cliente esperaria o prazo inteiro para receber o menu. Passado o descanso, uma nova
 * falha basta para descansar de novo.
 *
 * shortcut: cada worker tem o seu; compartilhar no Redis quando houver dezenas deles.
 */
export function createCircuitBreaker(clock: () => number = Date.now) {
  let failures = 0;
  let restsUntil = 0;
  return {
    isOpen: () => clock() < restsUntil,
    succeeded() {
      failures = 0;
    },
    failed() {
      failures += 1;
      if (failures >= FAILURES_TO_OPEN) restsUntil = clock() + REST_MS;
    },
  };
}
