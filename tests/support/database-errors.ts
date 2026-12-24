import { expect } from "vitest";

/** Códigos de erro do Postgres que os testes esperam encontrar. */
export const PG = {
  permissionDenied: "42501",
  exclusionViolation: "23P01",
  foreignKeyViolation: "23503",
  checkViolation: "23514",
  uniqueViolation: "23505",
  invalidParameter: "22023",
} as const;

/** Afirma que o Postgres recusou a operação pelo motivo certo e, se informada, pela regra certa. */
export async function expectDatabaseError(
  operation: Promise<unknown>,
  code: (typeof PG)[keyof typeof PG],
  rule?: string,
): Promise<void> {
  const outcome = await operation.then(
    () => "a operação foi aceita",
    (error: unknown) => findDatabaseError(error) ?? error,
  );
  expect(outcome).toMatchObject({
    originalCode: code,
    ...(rule && { originalMessage: expect.stringContaining(`"${rule}"`) }),
  });
}

export const postgresCode = (error: unknown): string | undefined =>
  findDatabaseError(error)?.originalCode;

function findDatabaseError(error: unknown): { originalCode: string } | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("originalCode" in error) return error as { originalCode: string };
  // O Prisma guarda o erro do driver em lugares diferentes conforme o tipo da consulta.
  for (const key of ["cause", "meta", "driverAdapterError"]) {
    const nested = findDatabaseError((error as Record<string, unknown>)[key]);
    if (nested) return nested;
  }
  return undefined;
}
