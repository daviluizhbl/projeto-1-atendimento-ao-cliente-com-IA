// No lugar do log do servidor. Nada é registrado; só se guarda o último erro, para a página
// saber que algo falhou em vez de ficar muda.

interface Details {
  err?: unknown;
}

let lastError: unknown = null;
export const takeLastError = (): unknown => {
  const error = lastError;
  lastError = null;
  return error;
};

const nothing = () => {};
const keepError = (details: Details) => {
  lastError = details.err ?? lastError;
};
const logger = { info: nothing, debug: nothing, warn: keepError, error: keepError };
export const getLogger = () => logger;
