import { OverloadedError, ValidationError } from "../errors";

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

const UNIQUE_VIOLATION = "23505";

export const isDuplicate = (error: unknown): boolean =>
  postgresErrorCode(error) === UNIQUE_VIOLATION;

const DEADLOCK = "40P01";

/** Duas transações se travaram, e o banco desfez esta por inteiro: ela pode tentar de novo. */
export const isDeadlock = (error: unknown): boolean => postgresErrorCode(error) === DEADLOCK;

/**
 * O cliente que se travou já não é o que se procurava: durante a espera, os dois cadastros de uma
 * pessoa viraram um. Travar o que ficou agora, já com outras linhas na mão, seria fora da ordem
 * combinada. `withTenant` recomeça a transação do zero, sem segurar nada.
 */
export class StaleLockError extends OverloadedError {
  override readonly name = "StaleLockError";
}

/**
 * O que já existe volta como erro do campo, e não como falha nossa. Envolve a transação inteira:
 * quem conferisse antes de gravar ainda perderia para outro pedido no mesmo instante.
 */
export async function refuseDuplicate<T>(
  field: string,
  problem: string,
  work: Promise<T>,
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isDuplicate(error)) throw new ValidationError({ [field]: [problem] });
    throw error;
  }
}
