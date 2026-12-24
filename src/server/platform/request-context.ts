import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestContext {
  correlationId: string;
}

const storage = new AsyncLocalStorage<RequestContext | undefined>();

export const runInRequestContext = <T>(context: RequestContext, work: () => T): T =>
  storage.run(context, work);

/** Para o que vive mais que a requisição que o criou: os logs dele não são dela. */
export const runOutsideRequest = <T>(work: () => T): T => storage.run(undefined, work);

export const currentRequestContext = (): RequestContext | undefined => storage.getStore();
