import { recordAudit } from "@/server/modules/audit/record-audit";
import { closeEntry, lockEntry, OPEN } from "@/server/modules/scheduling/waitlist/entries";
import { withTenant, type TenantDb } from "@/server/platform/db";

/**
 * O cliente não quer mais receber o que o negócio manda por conta própria: lembrete, vaga e
 * aviso de horário marcado. Quem escreve continua recebendo resposta, e mudança ou
 * cancelamento feito pela equipe ainda é avisado: calar isso faria a pessoa perder a viagem.
 *
 * Devolve se ela também saiu da lista de espera: sem poder avisar, não há o que esperar.
 */
export function optOut(
  tenantId: string,
  customerId: string,
  now = new Date(),
): Promise<{ leftWaitlist: boolean }> {
  return withTenant(tenantId, async (db) => {
    const actor = { type: "customer", id: customerId } as const;
    await setOptOut(db, tenantId, customerId, now);
    const entries = await db.waitlistEntry.findMany({
      where: { tenantId, customerId, status: { in: OPEN } },
      // A mesma ordem de quem distribui as ofertas, para que uma não espere pela outra.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    for (const { id } of entries) {
      const entry = await lockEntry(db, tenantId, id);
      if (OPEN.includes(entry.status)) await closeEntry(db, entry, "cancelled", actor, now);
    }
    return { leftWaitlist: entries.length > 0 };
  });
}

/** O cliente voltou a querer os avisos. */
export const optIn = (tenantId: string, customerId: string): Promise<void> =>
  withTenant(tenantId, (db) => setOptOut(db, tenantId, customerId, null));

/** Pedir de novo não muda nada nem repete a auditoria. */
async function setOptOut(
  db: TenantDb,
  tenantId: string,
  customerId: string,
  optedOutAt: Date | null,
): Promise<void> {
  const { count } = await db.customer.updateMany({
    where: { tenantId, id: customerId, optedOutAt: optedOutAt ? null : { not: null } },
    data: { optedOutAt },
  });
  if (count === 0) return;
  await recordAudit(
    db,
    tenantId,
    { type: "customer", id: customerId },
    {
      entityType: "customer",
      entityId: customerId,
      action: optedOutAt ? "opted_out" : "opted_in",
    },
  );
}
