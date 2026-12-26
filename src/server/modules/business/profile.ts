import type { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { findOutsideWorkingTime } from "@/server/modules/scheduling/affected";
import { lockAgendas } from "@/server/modules/scheduling/agenda-data";
import type { AgendaItem } from "@/server/modules/scheduling/agenda-item";
import { listProfessionalIds, releaseAgendas } from "@/server/modules/scheduling/working-time";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { refuseDuplicate } from "@/server/platform/db/errors";
import { AppError } from "@/server/platform/errors";
import type { profileBody } from "./input";

export type Profile = z.infer<typeof profileBody>;

const FIELDS = {
  name: true,
  phone: true,
  address: true,
  paymentMethods: true,
  timezone: true,
} as const;

/** Cada endereço antigo fica reservado para sempre: sem teto, um negócio pegaria todos. */
const MAX_SLUGS = 5;

export class TooManySlugsError extends AppError {
  constructor() {
    super(
      "too_many_slugs",
      409,
      "Este negócio já trocou de endereço vezes demais. Volte a um dos que ele já usou.",
    );
  }
}

export const getProfile = (tenantId: string): Promise<Profile> =>
  withTenant(tenantId, (db) => readProfile(db, tenantId));

/**
 * O que não veio fica como está. Trocar o fuso muda a hora de verdade em que o negócio abre: o
 * que já está marcado fica no mesmo instante, e o que cair fora do novo expediente volta em
 * `affected`.
 */
export function updateProfile(
  tenantId: string,
  changes: Partial<Profile>,
  actor: Actor,
  now = new Date(),
): Promise<{ profile: Profile; affected: AgendaItem[] }> {
  return withTenant(tenantId, async (db) => {
    const team = await listProfessionalIds(db, tenantId);
    await lockAgendas(db, team);
    const { timezone } = await readProfile(db, tenantId);
    await db.tenant.update({ where: { id: tenantId }, data: changes, select: { id: true } });
    const profile = await readProfile(db, tenantId);
    await recordAudit(db, tenantId, actor, {
      entityType: "business",
      entityId: tenantId,
      action: "profile_changed",
      before: { timezone },
      after: { timezone: profile.timezone },
    });
    if (timezone === profile.timezone) return { profile, affected: [] };
    await releaseAgendas(db, tenantId, team, now);
    return { profile, affected: await findOutsideWorkingTime(db, tenantId, team, now) };
  });
}

/** Troca o endereço do link público. O antigo continua levando ao negócio. */
export async function changeSlug(tenantId: string, slug: string, actor: Actor): Promise<void> {
  const change = withTenant(tenantId, async (db) => {
    // Uma troca por vez: sem isto, várias ao mesmo tempo passariam do teto.
    await db.$executeRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
    const used = await db.tenantSlug.findMany({ where: { tenantId }, select: { slug: true } });
    const isKnown = used.some((previous) => previous.slug === slug);
    if (!isKnown && used.length >= MAX_SLUGS) throw new TooManySlugsError();
    await db.tenant.update({ where: { id: tenantId }, data: { slug }, select: { id: true } });
    await recordAudit(db, tenantId, actor, {
      entityType: "business",
      entityId: tenantId,
      action: "slug_changed",
    });
  });
  await refuseDuplicate("slug", "Este endereço já é de outro negócio. Escolha outro.", change);
}

const readProfile = (db: TenantDb, tenantId: string): Promise<Profile> =>
  db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: FIELDS });
