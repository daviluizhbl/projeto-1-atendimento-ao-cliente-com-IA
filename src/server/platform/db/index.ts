import { Prisma } from "@/generated/prisma/client";
import { OverloadedError } from "../errors";
import { getLogger } from "../logging/logger";
import { getPrisma } from "./client";
import { isDeadlock, StaleLockError } from "./errors";

/** Tudo o que pertence a um negócio. Sessão e senha ficam de fora: só o login mexe nelas. */
export type TenantDb = Omit<Prisma.TransactionClient, "session" | "passwordReset">;

/**
 * O que se alcança antes de saber qual é o negócio. O SQL é para a varredura do outbox e para
 * travar linhas, e nem com ele se vai além do que o papel agendaia_system pode.
 */
export type SystemDb = Pick<
  Prisma.TransactionClient,
  | "tenant"
  | "tenantSlug"
  | "user"
  | "membership"
  | "memberInvite"
  | "session"
  | "passwordReset"
  | "messagingChannel"
  | "$queryRaw"
>;

/**
 * Executa `work` em uma transação que só enxerga e só grava dados de `tenantId`.
 * Quem garante é o Postgres (Row Level Security), mesmo que uma consulta esqueça o filtro.
 *
 * Se `work` lança `StaleLockError`, roda de novo em outra transação: lá dentro, só banco.
 */
export function withTenant<T>(tenantId: string, work: (db: TenantDb) => Promise<T>): Promise<T> {
  return transaction(async (tx) => {
    // `true` = vale só nesta transação, então a conexão volta limpa para o pool.
    await tx.$queryRaw`
      SELECT set_config('role', 'agendaia_tenant', true),
             set_config('app.tenant_id', ${tenantId}, true)`;
    return work(tx);
  });
}

/** Para o que vem antes de conhecer o negócio: login, convite, link público, webhook e outbox. */
export function withSystem<T>(work: (db: SystemDb) => Promise<T>): Promise<T> {
  return transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('role', 'agendaia_system', true)`;
    return work(tx);
  });
}

/** Folga: cada volta a mais exige que outros cadastros tenham virado um durante a espera. */
const MAX_ATTEMPTS = 5;

async function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  attempt = 1,
): Promise<T> {
  try {
    return await getPrisma().$transaction(work);
  } catch (error) {
    if (error instanceof StaleLockError && attempt < MAX_ATTEMPTS) {
      return transaction(work, attempt + 1);
    }
    if (error instanceof Prisma.PrismaClientValidationError) hideArguments(error);
    if (isTransactionTimeout(error)) throw new OverloadedError({ cause: error });
    // Quem tenta de novo o esconde, e ele é sempre defeito nosso: travas fora da ordem combinada.
    if (isDeadlock(error)) getLogger().warn({ err: error }, "impasse entre duas transações");
    throw error;
  }
}

/** Esperou demais por uma conexão livre, ou passou do tempo máximo de uma transação. */
const isTransactionTimeout = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2028";

/**
 * A mensagem deste erro repete os argumentos da consulta, com nome e telefone de cliente.
 * Sai daqui, e não no logger, porque o Next e o Node também escrevem erro no console.
 */
function hideArguments(error: Error): void {
  const [summary = ""] = error.message.trim().split("\n");
  error.stack = error.stack?.replace(error.message, summary);
  error.message = summary;
}
