import { expect } from "vitest";

/** Códigos de erro do Postgres que os testes esperam encontrar. */
export const PG = {
  permissionDenied: "42501",
  exclusionViolation: "23P01",
  foreignKeyViolation: "23503",
  checkViolation: "23514",
  uniqueViolation: "23505",
} as const;

/** Afirma que o Postgres recusou a operação, e pelo motivo certo. */
export async function expectDatabaseError(
  operation: Promise<unknown>,
  code: (typeof PG)[keyof typeof PG],
): Promise<void> {
  const outcome = await operation.then(
    () => "a operação foi aceita",
    (error: unknown) => postgresCode(error) ?? error,
  );
  expect(outcome).toBe(code);
}

export function postgresCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("originalCode" in error) return String(error.originalCode);
  // O Prisma guarda o erro do driver em lugares diferentes conforme o tipo da consulta.
  for (const key of ["cause", "meta", "driverAdapterError"]) {
    const nested = postgresCode((error as Record<string, unknown>)[key]);
    if (nested) return nested;
  }
  return undefined;
}
