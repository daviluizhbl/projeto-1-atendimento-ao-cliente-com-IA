import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { leaveWaitlists } from "@/server/modules/scheduling/waitlist/entries";
import type { TenantDb } from "@/server/platform/db";

interface CustomerRef {
  tenantId: string;
  customerId: string;
}

/**
 * O cliente não quer mais receber o que o negócio manda por conta própria: lembrete, vaga e
 * aviso de horário marcado. Quem escreve continua recebendo resposta, e mudança ou
 * cancelamento feito pela equipe ainda é avisado: calar isso faria a pessoa perder a viagem.
 *
 * Devolve se ela também saiu da lista de espera: sem poder avisar, não há o que esperar.
 * `actor` é a própria pessoa, ou quem da equipe anotou o pedido dela.
 */
export async function optOut(
  db: TenantDb,
  customer: CustomerRef,
  now: Date,
  actor = themselves(customer),
): Promise<{ leftWaitlist: boolean }> {
  await setOptOut(db, customer, now, actor);
  return { leftWaitlist: await leaveWaitlists(db, customer, actor, now) };
}

/** O cliente voltou a querer os avisos. */
export const optIn = (
  db: TenantDb,
  customer: CustomerRef,
  actor = themselves(customer),
): Promise<void> => setOptOut(db, customer, null, actor);

const themselves = ({ customerId }: CustomerRef): Actor => ({ type: "customer", id: customerId });

/** Pedir de novo não muda nada nem repete a auditoria. */
async function setOptOut(
  db: TenantDb,
  { tenantId, customerId }: CustomerRef,
  optedOutAt: Date | null,
  actor: Actor,
): Promise<void> {
  const { count } = await db.customer.updateMany({
    where: { tenantId, id: customerId, optedOutAt: optedOutAt ? null : { not: null } },
    data: { optedOutAt },
  });
  if (count === 0) return;
  await recordAudit(db, tenantId, actor, {
    entityType: "customer",
    entityId: customerId,
    action: optedOutAt ? "opted_out" : "opted_in",
  });
}
