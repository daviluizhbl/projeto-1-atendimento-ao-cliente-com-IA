import type { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { changeWorkingTime, listProfessionalIds } from "@/server/modules/scheduling/working-time";
import { withTenant, type TenantDb } from "@/server/platform/db";
import type { policiesBody, remindersBody } from "./input";
import { lockSettings } from "./lock-settings";

export type Policies = z.infer<typeof policiesBody>;
export type ReminderRule = z.infer<typeof remindersBody>["rules"][number];

const FIELDS = {
  slotStepMinutes: true,
  cancelMinNoticeMinutes: true,
  rescheduleMinNoticeMinutes: true,
  waitlistOfferMinutes: true,
  quietFromMinute: true,
  quietUntilMinute: true,
  dailyMessageLimit: true,
} as const;

export const getPolicies = (tenantId: string): Promise<Policies> =>
  withTenant(tenantId, (db) => readPolicies(db, tenantId));

/** O que não veio fica como está. */
export function updatePolicies(
  tenantId: string,
  changes: Partial<Policies>,
  actor: Actor,
  now = new Date(),
): Promise<Policies> {
  return withTenant(tenantId, async (db) => {
    const team = await listProfessionalIds(db, tenantId);
    // O passo da grade decide que horários a lista de espera enxerga.
    await changeWorkingTime(db, tenantId, team, now, async () => {
      const before = await readPolicies(db, tenantId);
      await db.tenantSettings.update({ where: { tenantId }, data: changes });
      await recordAudit(db, tenantId, actor, {
        entityType: "business",
        entityId: tenantId,
        action: "policies_changed",
        before,
        after: { ...before, ...changes },
      });
    });
    return readPolicies(db, tenantId);
  });
}

const readPolicies = (db: TenantDb, tenantId: string): Promise<Policies> =>
  db.tenantSettings.findUniqueOrThrow({ where: { tenantId }, select: FIELDS });

export const listReminderRules = (tenantId: string): Promise<ReminderRule[]> =>
  withTenant(tenantId, (db) => readRules(db, tenantId));

/**
 * Troca todos os lembretes. Os que saem da lista não são mais enviados, nem para o que já está
 * marcado. Os que entram valem para o que for marcado daqui em diante.
 */
export function replaceReminderRules(
  tenantId: string,
  rules: ReminderRule[],
  actor: Actor,
): Promise<ReminderRule[]> {
  return withTenant(tenantId, async (db) => {
    await lockSettings(db, tenantId);
    const before = await readRules(db, tenantId);
    await db.reminderRule.deleteMany({ where: { tenantId } });
    await db.reminderRule.createMany({ data: rules.map((rule) => ({ tenantId, ...rule })) });
    await recordAudit(db, tenantId, actor, {
      entityType: "business",
      entityId: tenantId,
      action: "reminders_changed",
      before: { rules: before },
      after: { rules },
    });
    return readRules(db, tenantId);
  });
}

const readRules = (db: TenantDb, tenantId: string): Promise<ReminderRule[]> =>
  db.reminderRule.findMany({
    where: { tenantId, active: true },
    orderBy: { minutesBefore: "desc" },
    select: { minutesBefore: true, asksForConfirmation: true },
  });
