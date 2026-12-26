import { recordAudit, SYSTEM, type Actor } from "@/server/modules/audit/record-audit";
import { visitorIdOf } from "@/server/modules/public-page/visitor";
import { ACTIVE } from "@/server/modules/scheduling/appointments";
import { leaveWaitlists } from "@/server/modules/scheduling/waitlist/entries";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { AppError, NotFoundError } from "@/server/platform/errors";
import { forgetRequestsOf } from "@/server/platform/idempotency";

/** Sem nome nem telefone, a equipe não saberia por quem esperar. */
export class CustomerExpectedError extends AppError {
  constructor() {
    super(
      "customer_expected",
      409,
      "Este cliente ainda tem horário marcado. Cancele o horário e tente de novo.",
    );
  }
}

/**
 * Apaga o que diz quem a pessoa é e tudo o que se conversou com ela. Os horários ficam, sem dono,
 * para a agenda e as contas do negócio baterem. Se ela voltar, é um cliente novo.
 */
export const eraseCustomer = (
  tenantId: string,
  customerId: string,
  actor: Actor,
  now = new Date(),
): Promise<void> =>
  withTenant(tenantId, async (db) => {
    const customer = await lockWhole(db, tenantId, customerId);
    if (!customer) throw new NotFoundError("Não encontramos este cliente.");
    const expected = await db.appointment.findFirst({
      where: { tenantId, customerId, status: { in: ACTIVE }, endsAt: { gt: now } },
      select: { id: true },
    });
    if (expected) throw new CustomerExpectedError();
    await erase(db, customer, { actor, reason: "requested", now });
  });

/** Os que não marcam, não escrevem, não esperam vaga nem têm o cadastro mexido desde `since`. */
export const inactiveSince = (tenantId: string, since: Date) => ({
  tenantId,
  anonymizedAt: null,
  updatedAt: { lt: since },
  appointments: { none: { endsAt: { gte: since } } },
  conversations: { none: { lastMessageAt: { gte: since } } },
  waitlistEntries: { none: { latestAt: { gte: since } } },
});

/** Apaga por falta de uso. Confere de novo antes: a pessoa pode ter voltado neste instante. */
export const eraseInactive = (
  tenantId: string,
  customerId: string,
  since: Date,
  now: Date,
): Promise<void> =>
  withTenant(tenantId, async (db) => {
    const customer = await lockWhole(db, tenantId, customerId);
    const stillInactive = await db.customer.count({
      where: { ...inactiveSince(tenantId, since), id: customerId },
    });
    if (!customer || stillInactive === 0) return;
    await erase(db, customer, { actor: SYSTEM, reason: "inactive", now });
  });

interface LockedCustomer {
  tenantId: string;
  id: string;
  phone: string | null;
}

/** Por inteiro: quem marca, escreve ou responde por ele neste instante termina antes, ou espera. */
async function lockWhole(
  db: TenantDb,
  tenantId: string,
  id: string,
): Promise<LockedCustomer | undefined> {
  const [customer] = await db.$queryRaw<LockedCustomer[]>`
    SELECT tenant_id AS "tenantId", id, phone FROM customers
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND anonymized_at IS NULL
    FOR UPDATE`;
  return customer;
}

async function erase(
  db: TenantDb,
  { tenantId, id, phone }: LockedCustomer,
  { actor, reason, now }: { actor: Actor; reason: "requested" | "inactive"; now: Date },
): Promise<void> {
  await leaveWaitlists(db, { tenantId, customerId: id }, actor, now);
  await eraseConversations(db, tenantId, id, now);
  if (phone) {
    // Com o código vai a visita que ele abriu na página pública, e com ela o que se pediu lá.
    await db.phoneVerification.deleteMany({ where: { tenantId, phone } });
    await forgetRequestsOf(db, tenantId, visitorIdOf(phone));
  }
  await db.customer.update({
    where: { tenantId_id: { tenantId, id } },
    data: { name: null, phone: null, whatsappUserId: null, anonymizedAt: now },
  });
  await recordAudit(db, tenantId, actor, {
    entityType: "customer",
    entityId: id,
    action: "anonymized",
    after: { reason },
  });
}

/** O que foi dito some, e o que ainda ia ser dito não sai mais. */
async function eraseConversations(
  db: TenantDb,
  tenantId: string,
  customerId: string,
  now: Date,
): Promise<void> {
  const conversations = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM conversations
    WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customerId}::uuid
    ORDER BY id FOR UPDATE`;
  const ids = conversations.map(({ id }) => id);
  // Tudo em uma gravação só: a segunda travaria também a conversa de cada mensagem. A conta do
  // ID é a de `erasedIdOf`.
  await db.$executeRaw`
    UPDATE messages SET
      body = NULL,
      quoted_external_id = NULL,
      external_id = 'apagado:' || encode(sha256(convert_to(external_id, 'UTF8')), 'hex'),
      status = CASE WHEN status IN ('draft', 'queued') THEN 'discarded' ELSE status END,
      handled_at = CASE WHEN direction = 'inbound' THEN coalesce(handled_at, ${now}) END,
      updated_at = ${now}
    WHERE tenant_id = ${tenantId}::uuid AND conversation_id = ANY (${ids}::uuid[])`;
  await db.$executeRaw`
    UPDATE ai_runs SET output = NULL
    WHERE tenant_id = ${tenantId}::uuid AND conversation_id = ANY (${ids}::uuid[])`;
  await db.conversation.updateMany({
    where: { tenantId, id: { in: ids } },
    data: { status: "closed", state: {}, stateExpiresAt: null },
  });
}
