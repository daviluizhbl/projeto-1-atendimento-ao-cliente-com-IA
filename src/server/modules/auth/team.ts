import type { z } from "zod";
import { MemberRole } from "@/generated/prisma/enums";
import { recordAudit } from "@/server/modules/audit/record-audit";
import { leaveConversations } from "@/server/modules/conversations/staff-actions";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { refuseDuplicate } from "@/server/platform/db/errors";
import { NotFoundError, ValidationError } from "@/server/platform/errors";
import { LastOwnerError, OwnAccessError } from "./errors";
import type { memberChanges } from "./input";
import { canAttend, permissionsOf, permissionToGrant } from "./permissions";
import { actorOf, requireTeamChange, type Principal } from "./principal";

export interface Member {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  professional: { id: string; name: string } | null;
  canViewAllSchedules: boolean;
  active: boolean;
}

const FIELDS = {
  id: true,
  role: true,
  professional: { select: { id: true, name: true } },
  canViewAllSchedules: true,
  disabledAt: true,
  user: { select: { name: true, email: true } },
} as const;

const TAKEN = "Este profissional já tem um acesso ao painel.";

/** Todos, inclusive os desativados: eles podem voltar. */
export const listTeam = (tenantId: string): Promise<Member[]> =>
  withTenant(tenantId, async (db) => {
    const members = await db.membership.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
      select: FIELDS,
    });
    return members.map(toMember).sort((a, b) => Number(b.active) - Number(a.active));
  });

/**
 * O que não veio fica como está. Vale na hora: as permissões são lidas a cada requisição, e
 * desativar encerra as sessões.
 */
export function updateMember(
  principal: Principal,
  id: string,
  { active, ...access }: z.infer<typeof memberChanges>,
  now = new Date(),
): Promise<Member> {
  const { tenantId } = principal;
  const update = withTenant(tenantId, async (db) => {
    const before = await lockMember(db, tenantId, id);
    const { role = before.role, professionalId } = access;
    requireTeamChange(principal, before.role, role);
    const losesAccess = active === false || role !== before.role;
    if (id === principal.membershipId && losesAccess) throw new OwnAccessError();
    if (professionalId && professionalId !== before.professional?.id) {
      await requireFreeProfessional(db, tenantId, professionalId);
    }

    const data = {
      ...access,
      ...(active !== undefined && { disabledAt: active ? null : (before.disabledAt ?? now) }),
    };
    const next = { ...before, ...data, role };
    // Antes de gravar: trocar o profissional trava o vínculo inteiro. Quem está com uma conversa
    // dele na mão pararia nessa trava, e nós, na conversa.
    if (!canAttend(next)) {
      await leaveConversations(db, { tenantId, memberId: id, actor: actorOf(principal) });
    }
    await expireInvites(db, tenantId, next, now);
    const where = { tenantId_id: { tenantId, id } };
    await db.membership.update({ where, data, select: { id: true } });
    await requireAnOwner(db, tenantId);
    const after = await findMember(db, tenantId, id);
    await recordAudit(db, tenantId, actorOf(principal), {
      entityType: "membership",
      entityId: id,
      action: "updated",
      before: auditedFields(before),
      after: auditedFields(after),
    });
    return toMember(after);
  });
  return refuseDuplicate("professionalId", TAKEN, update);
}

/** O profissional existe e ninguém entra no painel como ele. */
export async function requireFreeProfessional(
  db: TenantDb,
  tenantId: string,
  professionalId: string | null,
): Promise<void> {
  if (professionalId === null) return;
  const professional = await db.professional.findUnique({
    where: { tenantId_id: { tenantId, id: professionalId } },
    select: { membership: { select: { id: true } } },
  });
  if (!professional) throw new NotFoundError("Não encontramos este profissional.");
  if (professional.membership) throw new ValidationError({ professionalId: [TAKEN] });
}

/**
 * Trava também todos os donos, sempre na mesma ordem: dois que se rebaixassem ao mesmo tempo
 * deixariam o negócio sem nenhum. Depois dela é que vêm as conversas da pessoa, a mesma ordem
 * de quem responde a um cliente. NO KEY: quem só precisa que o vínculo exista não espera por ela.
 */
async function lockMember(db: TenantDb, tenantId: string, id: string) {
  await db.$executeRaw`
    SELECT 1 FROM memberships
    WHERE tenant_id = ${tenantId}::uuid AND (role = 'owner' OR id = ${id}::uuid)
    ORDER BY id FOR NO KEY UPDATE`;
  return findMember(db, tenantId, id);
}

/**
 * Convite é um acesso dado em nome de quem convidou. Quem não pode mais dar aquele papel não o
 * deixa valendo, nem para voltar por ele. Vence em vez de sumir: outra pessoa pode reenviá-lo.
 */
async function expireInvites(
  db: TenantDb,
  tenantId: string,
  member: Pick<StoredMember, "id" | "role" | "canViewAllSchedules" | "disabledAt">,
  now: Date,
): Promise<void> {
  const permissions = permissionsOf(member);
  const beyond = Object.values(MemberRole).filter(
    (role) => member.disabledAt || !permissions.has(permissionToGrant(role)),
  );
  await db.memberInvite.updateMany({
    where: {
      ...{ tenantId, invitedById: member.id, role: { in: beyond } },
      ...{ acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
    },
    data: { expiresAt: now },
  });
}

async function requireAnOwner(db: TenantDb, tenantId: string): Promise<void> {
  const owners = await db.membership.count({
    where: { tenantId, role: "owner", disabledAt: null, user: { disabledAt: null } },
  });
  if (owners === 0) throw new LastOwnerError();
}

async function findMember(db: TenantDb, tenantId: string, id: string) {
  const member = await db.membership.findUnique({
    where: { tenantId_id: { tenantId, id } },
    select: FIELDS,
  });
  if (!member) throw new NotFoundError("Não encontramos esta pessoa na equipe.");
  return member;
}

type StoredMember = Awaited<ReturnType<typeof findMember>>;

const toMember = ({ user, disabledAt, ...member }: StoredMember): Member => ({
  ...member,
  ...user,
  active: disabledAt === null,
});

const auditedFields = ({ role, professional, canViewAllSchedules, disabledAt }: StoredMember) => ({
  role,
  professionalId: professional?.id ?? null,
  canViewAllSchedules,
  active: disabledAt === null,
});
