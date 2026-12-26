import { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { lockSettings } from "@/server/modules/business/lock-settings";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { whole } from "@/server/platform/http/fields";

const TEN_YEARS = 3_650;

/**
 * O ID que reconhece uma mensagem repetida some junto com o texto dela. A Meta insiste por até 7
 * dias: antes de um mês, uma repetição entraria de novo na conversa.
 */
export const MIN_MESSAGE_DAYS = 30;

/** Os mesmos limites do CHECK em tenant_settings. */
const periodsBody = z.strictObject({
  /** O texto das conversas e o motivo dos bloqueios. */
  messageRetentionDays: whole(MIN_MESSAGE_DAYS, TEN_YEARS),
  /** O cadastro de quem não aparece mais. */
  inactiveCustomerRetentionDays: whole(90, TEN_YEARS),
});
export const periodsChanges = periodsBody.partial();

export type Periods = z.infer<typeof periodsBody>;

const FIELDS = { messageRetentionDays: true, inactiveCustomerRetentionDays: true } as const;

export const getPeriods = (tenantId: string): Promise<Periods> =>
  withTenant(tenantId, (db) => readPeriods(db, tenantId));

/** Por quanto tempo guardar. O que não veio fica como está. */
export const updatePeriods = (
  tenantId: string,
  changes: Partial<Periods>,
  actor: Actor,
): Promise<Periods> =>
  withTenant(tenantId, async (db) => {
    await lockSettings(db, tenantId);
    const before = await readPeriods(db, tenantId);
    const after = { ...before, ...changes };
    await db.tenantSettings.update({ where: { tenantId }, data: changes });
    await recordAudit(db, tenantId, actor, {
      entityType: "business",
      entityId: tenantId,
      action: "retention_changed",
      before,
      after,
    });
    return after;
  });

export const readPeriods = (db: TenantDb, tenantId: string): Promise<Periods> =>
  db.tenantSettings.findUniqueOrThrow({ where: { tenantId }, select: FIELDS });
