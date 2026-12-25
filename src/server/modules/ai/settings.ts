import type { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import type { aiSettingsBody } from "@/server/modules/business/input";
import { withTenant, type TenantDb } from "@/server/platform/db";

export type AiSettingsInput = z.infer<typeof aiSettingsBody>;

const FIELDS = {
  enabled: true,
  assistantName: true,
  tone: true,
  executeConfidence: true,
  clarifyConfidence: true,
  automatedCategories: true,
  greetingMessage: true,
  handoffMessage: true,
  fallbackMessage: true,
} as const;

export const getAiSettings = (tenantId: string): Promise<AiSettingsInput> =>
  withTenant(tenantId, (db) => readSettings(db, tenantId));

/** Vale para a próxima mensagem que chegar. */
export function updateAiSettings(
  tenantId: string,
  settings: AiSettingsInput,
  actor: Actor,
): Promise<AiSettingsInput> {
  return withTenant(tenantId, async (db) => {
    const before = await readSettings(db, tenantId);
    await db.aiSettings.update({ where: { tenantId }, data: settings });
    await recordAudit(db, tenantId, actor, {
      entityType: "business",
      entityId: tenantId,
      action: "ai_settings_changed",
      before: auditedFields(before),
      after: auditedFields(settings),
    });
    return settings;
  });
}

const readSettings = (db: TenantDb, tenantId: string): Promise<AiSettingsInput> =>
  db.aiSettings.findUniqueOrThrow({ where: { tenantId }, select: FIELDS });

/** Os textos ficam de fora da auditoria: só o que decide o que o robô faz sozinho. */
const auditedFields = ({
  enabled,
  executeConfidence,
  clarifyConfidence,
  automatedCategories,
}: AiSettingsInput) => ({ enabled, executeConfidence, clarifyConfidence, automatedCategories });
