/** O navegador pode recusar o armazenamento: aí nada se guarda, e nada quebra. */
function attempt<Result>(work: () => Result): Result | null {
  try {
    return work();
  } catch {
    return null;
  }
}

/** Dura enquanto a aba durar, e nenhuma outra aba vê. */
export const tabStorage = {
  read: (key: string): string | null => attempt(() => sessionStorage.getItem(key)),
  /** Nulo: apaga. */
  write: (key: string, text: string | null): void => {
    attempt(() =>
      text === null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, text),
    );
  },
  forget: (prefix: string): void => {
    attempt(() => {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith(prefix)) sessionStorage.removeItem(key);
      }
    });
  },
};
