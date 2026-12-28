// No lugar do ID que liga os logs de um pedido: a demonstração não tem logs.

export const currentRequestContext = () => undefined;
export const runInRequestContext = <T>(_context: unknown, work: () => T): T => work();
