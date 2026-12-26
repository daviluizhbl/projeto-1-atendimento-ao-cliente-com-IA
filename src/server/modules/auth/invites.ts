import { addDays } from "date-fns";
import type { z } from "zod";
import type { MemberRole } from "@/generated/prisma/enums";
import { recordAudit } from "@/server/modules/audit/record-audit";
import { requireEmail, sendEmail } from "@/server/modules/email/send-email";
import { getEnv } from "@/server/platform/config/env";
import { createToken, sha256 } from "@/server/platform/crypto";
import { withSystem, withTenant, type SystemDb, type TenantDb } from "@/server/platform/db";
import { isDuplicate, refuseDuplicate } from "@/server/platform/db/errors";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/platform/errors";
import { countUse } from "@/server/platform/http/rate-limit";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import { getLogger } from "@/server/platform/logging/logger";
import { AccessDisabledError, InvalidInviteError } from "./errors";
import type { acceptInviteBody, inviteBody } from "./input";
import { hashPassword } from "./passwords";
import { actorOf, requireTeamChange, type Principal } from "./principal";
import { openSession } from "./sessions";
import { requireFreeProfessional } from "./team";

export const INVITE_DAYS = 7;
/** Cada um é um e-mail na caixa de alguém que pode não esperar por ele. */
export const INVITES_PER_BUSINESS = { name: "invite:business", points: 30, seconds: 60 * 60 };
/** O segredo do link não se adivinha: isto poupa a conta da senha, que é cara de propósito. */
const PER_IP = { name: "invite:ip", points: 30, seconds: 15 * 60 };

export interface Invite {
  id: string;
  email: string;
  role: MemberRole;
  professional: { id: string; name: string } | null;
  canViewAllSchedules: boolean;
  expiresAt: Date;
  /** Falso se o e-mail não saiu: só resta reenviar. */
  emailSent: boolean;
}

const OPEN = { acceptedAt: null, revokedAt: null } as const;
const FIELDS = {
  id: true,
  email: true,
  role: true,
  professional: { select: { id: true, name: true } },
  canViewAllSchedules: true,
  expiresAt: true,
  tokenHash: true,
} as const;

/** Os que ainda não foram aceitos nem cancelados, inclusive os vencidos: dá para reenviar. */
export const listInvites = (tenantId: string): Promise<Invite[]> =>
  withTenant(tenantId, async (db) => {
    const invites = await db.memberInvite.findMany({
      where: { tenantId, ...OPEN },
      orderBy: { createdAt: "asc" },
      select: FIELDS,
    });
    return invites.map(toInvite);
  });

/** Convida por e-mail. Quem já tinha um convite no ar fica com este. */
export async function inviteMember(
  principal: Principal,
  input: z.infer<typeof inviteBody>,
  key: RequestKey,
  now = new Date(),
): Promise<Invite> {
  requireEmail();
  const { tenantId, membershipId: invitedById } = principal;
  await countUse(INVITES_PER_BUSINESS, tenantId);
  const { email, role, professionalId } = input;
  const token = createToken();
  let isNew = false;
  const creation = withTenant(tenantId, (db) =>
    runOnce(db, { tenantId, ...key, request: input }, now, async () => {
      await lockInviter(db, principal);
      const open = await lockOpen(db, tenantId, email);
      await requireOutsider(db, tenantId, email);
      await requireFreeProfessional(db, tenantId, professionalId);
      requireTeamChange(principal, role, ...(open ? [open.role] : []));

      const data = { ...input, invitedById, ...linkTo(token, now) };
      const { id } = open
        ? await db.memberInvite.update({ where: { id: open.id }, data, select: { id: true } })
        : await db.memberInvite.create({ data: { tenantId, ...data }, select: { id: true } });
      await audit(db, principal, id, "sent", { role, professionalId });
      isNew = true;
      return id;
    }),
  );
  const id = await refuseDuplicate("email", "Já há um convite para este e-mail.", creation);
  // Quem repete o pedido não manda outro e-mail, que mataria o link do primeiro.
  if (isNew) await deliver(principal, id, email, token);
  return withTenant(tenantId, async (db) => toInvite(await findOpen(db, tenantId, id)));
}

/** Manda outro link. O anterior deixa de valer. */
export async function resendInvite(
  principal: Principal,
  id: string,
  now = new Date(),
): Promise<Invite> {
  requireEmail();
  const { tenantId, membershipId: invitedById } = principal;
  await countUse(INVITES_PER_BUSINESS, tenantId);
  const token = createToken();
  const { email } = await withTenant(tenantId, async (db) => {
    await lockInviter(db, principal);
    const invite = await lockInvite(db, tenantId, id);
    requireTeamChange(principal, invite.role);
    await db.memberInvite.update({
      where: { id },
      data: { invitedById, ...linkTo(token, now) },
      select: { id: true },
    });
    await audit(db, principal, id, "resent");
    return invite;
  });
  await deliver(principal, id, email, token);
  return withTenant(tenantId, async (db) => toInvite(await findOpen(db, tenantId, id)));
}

export const revokeInvite = (principal: Principal, id: string, now = new Date()): Promise<void> =>
  withTenant(principal.tenantId, async (db) => {
    const { role } = await lockInvite(db, principal.tenantId, id);
    requireTeamChange(principal, role);
    await db.memberInvite.update({
      where: { id },
      data: { revokedAt: now, tokenHash: null },
      select: { id: true },
    });
    await audit(db, principal, id, "revoked");
  });

export const linkTo = (token: string, now: Date) => ({
  tokenHash: sha256(token),
  expiresAt: addDays(now, INVITE_DAYS),
});

/** Depois do #: o navegador não manda esse trecho ao servidor, então ele não cai em log. */
export const inviteUrl = (appUrl: string, token: string): string => `${appUrl}/convite#${token}`;

/** Quem falhou aparece na lista como não enviado, e a equipe reenvia. */
async function deliver(
  { tenantId, tenant }: Principal,
  id: string,
  email: string,
  token: string,
): Promise<void> {
  try {
    await sendEmail({
      to: email,
      content: {
        kind: "team_invite",
        businessName: tenant.name,
        url: inviteUrl(getEnv().APP_URL, token),
      },
    });
  } catch (error) {
    getLogger().error({ err: error, inviteId: id }, "o convite não saiu");
    await withTenant(tenantId, (db) =>
      db.memberInvite.updateMany({
        where: { tenantId, id, tokenHash: sha256(token) },
        data: { tokenHash: null },
      }),
    );
  }
}

/**
 * Espera quem estiver mudando o acesso de quem convida. Sem isto, o convite gravado no mesmo
 * instante escaparia de vencer com os outros (`expireInvites`, em `team.ts`).
 */
async function lockInviter(
  db: TenantDb,
  { tenantId, membershipId, role }: Principal,
): Promise<void> {
  const unchanged = await db.$queryRaw<unknown[]>`
    SELECT 1 FROM memberships
    WHERE tenant_id = ${tenantId}::uuid AND id = ${membershipId}::uuid
      AND role = ${role}::member_role AND disabled_at IS NULL
    FOR SHARE`;
  if (unchanged.length === 0) throw new ForbiddenError();
}

/** O convite no ar para este e-mail. Se alguém o está aceitando agora, espera: ele já não está. */
async function lockOpen(db: TenantDb, tenantId: string, email: string) {
  await db.$executeRaw`
    SELECT 1 FROM member_invites
    WHERE tenant_id = ${tenantId}::uuid AND email = ${email}
      AND accepted_at IS NULL AND revoked_at IS NULL
    FOR UPDATE`;
  return db.memberInvite.findFirst({
    where: { tenantId, email, ...OPEN },
    select: { id: true, role: true },
  });
}

async function requireOutsider(db: TenantDb, tenantId: string, email: string): Promise<void> {
  const member = await db.membership.findFirst({
    where: { tenantId, user: { email } },
    select: { disabledAt: true },
  });
  if (!member) return;
  throw new ValidationError({
    email: [
      member.disabledAt
        ? "Esta pessoa já fez parte da equipe. Reative o acesso dela na lista."
        : "Esta pessoa já faz parte da equipe.",
    ],
  });
}

/** Trava antes de ler: o papel conferido precisa ser o que o convite vai ter. */
async function lockInvite(db: TenantDb, tenantId: string, id: string) {
  await db.$executeRaw`
    SELECT 1 FROM member_invites
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return findOpen(db, tenantId, id);
}

async function findOpen(db: TenantDb, tenantId: string, id: string) {
  const invite = await db.memberInvite.findFirst({
    where: { tenantId, id, ...OPEN },
    select: FIELDS,
  });
  if (!invite) throw notFound();
  return invite;
}

const notFound = () => new NotFoundError("Este convite já foi aceito ou cancelado.");

const toInvite = ({
  tokenHash,
  ...invite
}: Omit<Invite, "emailSent"> & { tokenHash: string | null }): Invite => ({
  ...invite,
  emailSent: tokenHash !== null,
});

const audit = (
  db: TenantDb,
  principal: Principal,
  entityId: string,
  action: string,
  after?: object,
): Promise<void> =>
  recordAudit(db, principal.tenantId, actorOf(principal), {
    entityType: "member_invite",
    entityId,
    action,
    after,
  });

// ─────────────────────────── Do lado de quem foi convidado ───────────────────────────

export interface InvitePreview {
  businessName: string;
  email: string;
  /** Quem já tem conta não escolhe nome nem senha. */
  hasAccount: boolean;
}

export async function previewInvite(
  token: string,
  ip: string,
  now = new Date(),
): Promise<InvitePreview> {
  await countUse(PER_IP, ip);
  return withSystem(async (db) => {
    const { email, tenant } = await findByToken(db, token, now);
    const user = await db.user.findUnique({ where: { email }, select: { id: true } });
    return { businessName: tenant.name, email, hasAccount: user !== null };
  });
}

/**
 * Entra na equipe. Quem ainda não tinha conta escolhe nome e senha e já sai com uma sessão. De
 * quem tinha, o link só acrescenta o vínculo: para entrar, a senha de sempre.
 */
export async function acceptInvite(
  { token, name, password }: z.infer<typeof acceptInviteBody>,
  ip: string,
  now = new Date(),
): Promise<string | null> {
  const { hasAccount } = await previewInvite(token, ip, now);
  if (!hasAccount && (!name || !password)) {
    throw new ValidationError({
      ...(!name && { name: ["Informe seu nome."] }),
      ...(!password && { password: ["Escolha uma senha."] }),
    });
  }
  // Fora da transação: o hash é lento de propósito e prenderia uma conexão.
  const passwordHash = hasAccount ? "" : await hashPassword(password ?? "");

  const joining = withSystem(async (db) => {
    // Pode ter vencido enquanto a senha era calculada. No relógio do banco: é por ele que se
    // cria a conta e o vínculo.
    const valid = await db.$queryRaw<unknown[]>`
      SELECT 1 FROM member_invites
      WHERE token_hash = ${sha256(token)} AND expires_at > now() FOR UPDATE`;
    if (valid.length === 0) throw new InvalidInviteError();
    const invite = await findByToken(db, token, now);
    const { id, tenantId, email, role, canViewAllSchedules } = invite;
    const known = await db.user.findUnique({
      where: { email },
      select: { id: true, disabledAt: true },
    });
    if (known?.disabledAt) throw new AccessDisabledError();
    const { id: userId } =
      known ??
      (await db.user.create({
        data: { email, name: name ?? email, passwordHash },
        select: { id: true },
      }));
    const professionalId = await stillFree(db, tenantId, invite.professionalId);
    await db.membership.create({
      data: { tenantId, userId, role, professionalId, canViewAllSchedules },
      select: { id: true },
    });
    // Por último: enquanto ele está em aberto, o banco deixa criar a conta e o vínculo.
    await db.memberInvite.update({
      where: { id },
      data: { acceptedAt: now },
      select: { id: true },
    });
    return known ? null : openSession(db, { userId, tenantId }, now);
  });
  return joining.catch((error: unknown) => {
    // Alguém criou a conta ou ligou o profissional a outra pessoa neste mesmo instante.
    throw isDuplicate(error) ? new InvalidInviteError() : error;
  });
}

async function findByToken(db: SystemDb, token: string, now: Date) {
  const invite = await db.memberInvite.findUnique({
    where: { tokenHash: sha256(token), ...OPEN },
    select: {
      id: true,
      tenantId: true,
      email: true,
      role: true,
      professionalId: true,
      canViewAllSchedules: true,
      expiresAt: true,
      tenant: { select: { name: true, status: true } },
    },
  });
  if (!invite || invite.expiresAt <= now || invite.tenant.status !== "active") {
    throw new InvalidInviteError();
  }
  return invite;
}

/** Se o profissional ganhou outro login depois do convite, a pessoa entra sem ele. */
async function stillFree(
  db: SystemDb,
  tenantId: string,
  professionalId: string | null,
): Promise<string | null> {
  if (professionalId === null) return null;
  const taken = await db.membership.findFirst({
    where: { tenantId, professionalId },
    select: { id: true },
  });
  return taken ? null : professionalId;
}
