import { sha256 } from "./crypto";
import type { TenantDb } from "./db";
import { AppError } from "./errors";

const HEADER = "idempotency-key";
const KEY_FORMAT = /^[A-Za-z0-9_-]{8,100}$/;
const VALID_FOR_MS = 24 * 60 * 60 * 1000;

export interface RequestKey {
  /** O que está sendo feito e por quem. A mesma chave em outra pessoa é outro pedido. */
  scope: string;
  /** Criada por quem pede, e repetida por ele quando tenta de novo. */
  key: string;
}

interface Operation extends RequestKey {
  tenantId: string;
  /** Os dados do pedido, já validados. */
  request: object;
}

/** Sem a chave, um clique duplo marcaria dois horários: por isso ela é obrigatória. */
export class MissingIdempotencyKeyError extends AppError {
  constructor() {
    super(
      "idempotency_key_required",
      400,
      "Não foi possível identificar o pedido. Atualize a página e tente de novo.",
    );
  }
}

export class IdempotencyKeyReusedError extends AppError {
  constructor() {
    super(
      "idempotency_key_reused",
      422,
      "Este pedido já foi enviado com outros dados. Atualize a página e tente de novo.",
    );
  }
}

/** Lê a chave do cabeçalho Idempotency-Key. `requester` é o ID de quem está pedindo. */
export function requestKey(request: Request, operation: string, requester: string): RequestKey {
  const key = request.headers.get(HEADER) ?? "";
  if (!KEY_FORMAT.test(key)) throw new MissingIdempotencyKeyError();
  return { scope: `${operation}:${requester}`, key };
}

/**
 * Executa `work` uma única vez por chave e devolve o ID do que ele criou. Quem repete o
 * pedido recebe o mesmo ID; se a repetição chega no meio da primeira, espera por ela.
 *
 * Roda na transação de quem chama: se `work` falhar, a chave não fica gasta.
 */
export async function runOnce(
  db: TenantDb,
  { tenantId, scope, key, request }: Operation,
  now: Date,
  work: () => Promise<string>,
): Promise<string> {
  const id = { tenantId, scope, key };
  // O pedido leva nome e telefone; aqui só fica o resumo dele.
  const requestHash = sha256(JSON.stringify(request));

  await db.idempotencyKey.deleteMany({ where: { ...id, expiresAt: { lte: now } } });
  // Se outra transação acabou de gravar a mesma chave, esta linha espera ela terminar.
  const { count } = await db.idempotencyKey.createMany({
    data: { ...id, requestHash, expiresAt: new Date(now.getTime() + VALID_FOR_MS) },
    skipDuplicates: true,
  });

  if (count === 0) {
    const first = await db.idempotencyKey.findUniqueOrThrow({
      where: { tenantId_scope_key: id },
      select: { requestHash: true, response: true },
    });
    if (first.requestHash !== requestHash) throw new IdempotencyKeyReusedError();
    return first.response as string;
  }

  const created = await work();
  await db.idempotencyKey.update({
    where: { tenantId_scope_key: id },
    data: { response: created },
  });
  return created;
}

/**
 * Apaga o que alguém pediu, para quando o ID dele vem de um dado pessoal. Pula o que estiver em
 * uso: a chave vem antes de tudo na ordem das travas, e aqui já se segura o cliente.
 */
export async function forgetRequestsOf(
  db: TenantDb,
  tenantId: string,
  requester: string,
): Promise<void> {
  await db.$executeRaw`
    DELETE FROM idempotency_keys
    WHERE tenant_id = ${tenantId}::uuid AND ctid = ANY (ARRAY(
      SELECT ctid FROM idempotency_keys
      WHERE tenant_id = ${tenantId}::uuid AND split_part(scope, ':', 2) = ${requester}
      FOR UPDATE SKIP LOCKED))`;
}
