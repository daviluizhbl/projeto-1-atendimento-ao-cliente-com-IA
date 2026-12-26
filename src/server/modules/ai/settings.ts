import type { z } from "zod";
import type { ConversationCategory } from "@/generated/prisma/enums";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import type { aiSettingsChanges } from "@/server/modules/business/input";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { ValidationError } from "@/server/platform/errors";

type AiSettings = Awaited<ReturnType<typeof readSettings>>;
type AiSettingsChanges = z.infer<typeof aiSettingsChanges>;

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

export const getAiSettings = (tenantId: string): Promise<AiSettings> =>
  withTenant(tenantId, (db) => readSettings(db, tenantId));

/** O que não veio fica como está. Vale para a próxima mensagem que chegar. */
export function updateAiSettings(
  tenantId: string,
  { automatedCategories: categories, ...rest }: AiSettingsChanges,
  actor: Actor,
): Promise<AiSettings> {
  return withTenant(tenantId, async (db) => {
    // Os dois limites se conferem um contra o outro, e cada um pode vir de uma tela.
    await db.$executeRaw`
      SELECT 1 FROM ai_settings WHERE tenant_id = ${tenantId}::uuid FOR NO KEY UPDATE`;
    const before = await readSettings(db, tenantId);
    const changes = {
      ...rest,
      automatedCategories: withChanges(before.automatedCategories, categories),
    };
    const settings = { ...before, ...changes };
    if (settings.clarifyConfidence >= settings.executeConfidence) {
      throw new ValidationError({
        clarifyConfidence: ["Precisa ser menor que o limite para agir sozinho."],
      });
    }
    await db.aiSettings.update({ where: { tenantId }, data: changes });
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

const readSettings = (db: TenantDb, tenantId: string) =>
  db.aiSettings.findUniqueOrThrow({ where: { tenantId }, select: FIELDS });

/** Duas telas mudando assuntos diferentes não desfazem uma a outra. */
const withChanges = (
  current: ConversationCategory[],
  { add, remove }: NonNullable<AiSettingsChanges["automatedCategories"]> = { add: [], remove: [] },
): ConversationCategory[] =>
  [...new Set([...current, ...add])].filter((category) => !remove.includes(category));

/** Os textos ficam de fora da auditoria: só o que decide o que o robô faz sozinho. */
const auditedFields = ({
  enabled,
  executeConfidence,
  clarifyConfidence,
  automatedCategories,
}: AiSettings) => ({ enabled, executeConfidence, clarifyConfidence, automatedCategories });
