import { expect } from "vitest";
import { findPostgresError } from "@/server/platform/db/errors";

/** Códigos de erro do Postgres que os testes esperam encontrar. */
export const PG = {
  permissionDenied: "42501",
  exclusionViolation: "23P01",
  deadlock: "40P01",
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
    (error: unknown) => findPostgresError(error) ?? error,
  );
  expect(outcome).toMatchObject({
    originalCode: code,
    ...(rule && { originalMessage: expect.stringContaining(`"${rule}"`) }),
  });
}
