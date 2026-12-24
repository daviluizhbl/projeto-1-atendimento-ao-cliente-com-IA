export const CORRELATION_HEADER = "x-correlation-id";

// Formato restrito: o valor vem de fora e vai parar em log e cabeçalho de resposta.
const ACCEPTED_FORMAT = /^[A-Za-z0-9_-]{8,64}$/;

/** Reaproveita o ID recebido, se for bem-formado, ou cria um. */
export function resolveCorrelationId(headers: Headers): string {
  const received = headers.get(CORRELATION_HEADER);
  return received && ACCEPTED_FORMAT.test(received) ? received : crypto.randomUUID();
}
