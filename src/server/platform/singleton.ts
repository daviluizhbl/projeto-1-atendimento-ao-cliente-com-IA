import { runOutsideRequest } from "./request-context";

const store = globalThis as typeof globalThis & { __agendaia?: Map<string, unknown> };

/**
 * Uma instância por processo. Fica em globalThis porque o recarregamento do Next em
 * desenvolvimento reavalia os módulos, e cada reavaliação abriria novas conexões.
 */
export function singleton<T>(key: string, create: () => T): T {
  const instances = (store.__agendaia ??= new Map());
  if (!instances.has(key)) instances.set(key, runOutsideRequest(create));
  return instances.get(key) as T;
}
