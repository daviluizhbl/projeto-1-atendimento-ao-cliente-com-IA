import { subDays } from "date-fns";
import { withSystem, withTenant, type SystemDb, type TenantDb } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { eraseInactive, inactiveSince } from "./erase-customer";
import { readPeriods } from "./periods";

// Apaga o que passou do prazo. Pode rodar em dois processos ao mesmo tempo e parar no meio: cada
// passo é uma transação curta, que pula o que alguém está usando, e a volta seguinte continua.

/** Quantas linhas cada transação leva. */
const BATCH = 500;
/** Quantos clientes se leem de cada vez, para apagar um a um. */
const CUSTOMERS = 100;
/** O que a fila já fez. Um "sim" atrasado ainda precisa achar o aviso a que ele responde. */
const EVENT_DAYS = 90;
/** Vencido, o convite continua na lista da equipe por este tempo, para ser reenviado. */
const INVITE_DAYS = 30;
/** Um login criado à mão espera por este tempo o negócio dele. */
const LOGIN_DAYS = 30;

interface CleanUp {
  now?: Date;
  signal?: AbortSignal;
}

/** Uma volta por tudo. O erro em um negócio não impede os outros. */
export async function cleanUp({ now = new Date(), signal }: CleanUp = {}): Promise<void> {
  const tenants = await withSystem((db) => db.tenant.findMany({ select: { id: true } }));
  for (const { id: tenantId } of tenants) {
    if (signal?.aborted) return;
    await attempt({ tenantId }, () => cleanUpBusiness(tenantId, { now, signal }));
  }
  await attempt({}, () => cleanUpAccess({ now, signal }));
}

async function attempt(where: { tenantId?: string }, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    getLogger().error({ err: error, ...where }, "a limpeza do que venceu falhou");
  }
}

export async function cleanUpBusiness(
  tenantId: string,
  { now = new Date(), signal }: CleanUp = {},
): Promise<void> {
  const periods = await withTenant(tenantId, (db) => readPeriods(db, tenantId));
  const due: Due = {
    tenantId,
    now,
    textBefore: subDays(now, periods.messageRetentionDays),
    eventsBefore: subDays(now, EVENT_DAYS),
  };
  for (const step of BUSINESS_STEPS) {
    await untilDone(signal, () => withTenant(tenantId, (db) => step(db, due)));
  }
  await eraseTheInactive(tenantId, subDays(now, periods.inactiveCustomerRetentionDays), {
    now,
    signal,
  });
}

/** Repete enquanto vier um lote cheio. */
async function untilDone(
  signal: AbortSignal | undefined,
  step: () => Promise<number>,
  batch = BATCH,
): Promise<void> {
  let touched = batch;
  while (touched === batch && !signal?.aborted) touched = await step();
}

interface Due {
  tenantId: string;
  now: Date;
  /** O texto anterior a isto já não se guarda. */
  textBefore: Date;
  eventsBefore: Date;
}

/** Cada um devolve em quantas linhas mexeu. */
const BUSINESS_STEPS: ((db: TenantDb, due: Due) => Promise<number>)[] = [
  // As linhas ficam: são elas que contam quantas mensagens e quantas chamadas à IA houve.
  (db, { tenantId, now, textBefore }) => db.$executeRaw`
    UPDATE messages
    SET body = NULL, external_id = NULL, quoted_external_id = NULL, updated_at = ${now}
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY (ARRAY(
      SELECT id FROM messages
      WHERE tenant_id = ${tenantId}::uuid AND created_at < ${textBefore}
        AND (body IS NOT NULL OR external_id IS NOT NULL OR quoted_external_id IS NOT NULL)
      ORDER BY created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))`,
  (db, { tenantId, textBefore }) => db.$executeRaw`
    UPDATE ai_runs SET output = NULL
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY (ARRAY(
      SELECT id FROM ai_runs
      WHERE tenant_id = ${tenantId}::uuid AND created_at < ${textBefore} AND output IS NOT NULL
      ORDER BY created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))`,
  (db, { tenantId, textBefore }) => db.$executeRaw`
    UPDATE time_blocks SET reason = NULL
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY (ARRAY(
      SELECT id FROM time_blocks
      WHERE tenant_id = ${tenantId}::uuid AND ends_at < ${textBefore} AND reason IS NOT NULL
      LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))`,
  // O código venceu, e a visita que ele abriu também.
  (db, { tenantId, now }) => db.$executeRaw`
    DELETE FROM phone_verifications
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY (ARRAY(
      SELECT id FROM phone_verifications
      WHERE tenant_id = ${tenantId}::uuid AND expires_at < ${now}
        AND (session_expires_at IS NULL OR session_expires_at < ${now})
      LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))`,
  (db, { tenantId, now }) => db.$executeRaw`
    DELETE FROM idempotency_keys
    WHERE tenant_id = ${tenantId}::uuid AND ctid = ANY (ARRAY(
      SELECT ctid FROM idempotency_keys
      WHERE tenant_id = ${tenantId}::uuid AND expires_at < ${now}
      LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))`,
  // O que falhou e ninguém resolveu continua à espera da equipe.
  (db, { tenantId, eventsBefore }) => db.$executeRaw`
    DELETE FROM outbox_events
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY (ARRAY(
      SELECT id FROM outbox_events
      WHERE tenant_id = ${tenantId}::uuid
        AND ((status = 'done' AND processed_at < ${eventsBefore}) OR dismissed_at < ${eventsBefore})
      LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))`,
];

/** Um por transação, que cada um trava muita coisa. */
async function eraseTheInactive(
  tenantId: string,
  since: Date,
  { now, signal }: CleanUp & { now: Date },
): Promise<void> {
  const eraseSome = async () => {
    const inactive = await withTenant(tenantId, (db) =>
      db.customer.findMany({
        where: inactiveSince(tenantId, since),
        take: CUSTOMERS,
        select: { id: true },
      }),
    );
    for (const { id } of inactive) await eraseInactive(tenantId, id, since, now);
    return inactive.length;
  };
  await untilDone(signal, eraseSome, CUSTOMERS);
}

/** O que não é de nenhum negócio, ou que só o login alcança. */
async function cleanUpAccess({ now, signal }: CleanUp & { now: Date }): Promise<void> {
  const steps: ((db: SystemDb) => Promise<unknown[]>)[] = [
    (db) => db.$queryRaw`
      DELETE FROM sessions WHERE id = ANY (ARRAY(
        SELECT id FROM sessions WHERE expires_at < ${now}
        LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))
      RETURNING 1`,
    (db) => db.$queryRaw`
      DELETE FROM password_resets WHERE id = ANY (ARRAY(
        SELECT id FROM password_resets WHERE expires_at < ${now} OR used_at IS NOT NULL
        LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))
      RETURNING 1`,
    (db) => db.$queryRaw`
      DELETE FROM member_invites WHERE id = ANY (ARRAY(
        SELECT id FROM member_invites
        WHERE accepted_at IS NOT NULL OR revoked_at IS NOT NULL
          OR expires_at < ${subDays(now, INVITE_DAYS)}
        LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))
      RETURNING 1`,
  ];
  for (const step of steps) {
    await untilDone(signal, async () => (await withSystem(step)).length);
  }
  // Quem trabalhava em um negócio que saiu do sistema, e em nenhum outro. Quem tem um convite em
  // aberto fica: o banco não deixa apagar, porque ainda vai entrar com a senha que tem.
  await withSystem((db) =>
    db.user.deleteMany({
      where: {
        memberships: { none: {} },
        passwordReset: null,
        createdAt: { lt: subDays(now, LOGIN_DAYS) },
      },
    }),
  );
}
