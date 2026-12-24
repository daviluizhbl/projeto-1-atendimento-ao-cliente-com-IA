import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestContext {
  correlationId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const runInRequestContext = <T>(context: RequestContext, work: () => T): T =>
  storage.run(context, work);

export const currentRequestContext = (): RequestContext | undefined => storage.getStore();
