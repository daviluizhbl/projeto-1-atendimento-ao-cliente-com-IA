interface PostgresError {
  originalCode: string;
  originalMessage?: string;
}

/** O erro do Postgres por trás do erro do Prisma, se foi o banco que recusou a operação. */
export function findPostgresError(error: unknown): PostgresError | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("originalCode" in error) return error as PostgresError;
  // O Prisma guarda o erro do driver em lugares diferentes conforme o tipo da consulta.
  for (const key of ["cause", "meta", "driverAdapterError"]) {
    const nested = findPostgresError((error as Record<string, unknown>)[key]);
    if (nested) return nested;
  }
  return undefined;
}

/** Ex.: "23P01" quando a constraint de exclusão recusa a linha. */
export const postgresErrorCode = (error: unknown): string | undefined =>
  findPostgresError(error)?.originalCode;
