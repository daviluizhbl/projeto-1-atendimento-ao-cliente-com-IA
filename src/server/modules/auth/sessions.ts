import { createHash, randomBytes } from "node:crypto";
import { withSystem, type SystemDb } from "@/server/platform/db";
import { permissionsOf } from "./permissions";
import type { Principal } from "./principal";

const DAY_MS = 24 * 60 * 60 * 1000;
const IDLE_LIMIT_MS = 7 * DAY_MS;
export const SESSION_MAX_AGE_MS = 30 * DAY_MS;
/** Renovar a cada acesso seria uma escrita por página aberta. */
const RENEW_AFTER_MS = DAY_MS;

/** O banco guarda só o hash: quem ler a tabela não consegue entrar. */
const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Abre a sessão e devolve o token, que só existe no cookie de quem entrou. */
export async function openSession(
  db: SystemDb,
  member: { userId: string; tenantId: string },
  now = new Date(),
): Promise<string> {
  await db.session.deleteMany({ where: { ...member, expiresAt: { lte: now } } });

  const token = randomBytes(32).toString("base64url");
  await db.session.create({
    data: {
      ...member,
      tokenHash: hashToken(token),
      createdAt: now,
      expiresAt: new Date(now.getTime() + IDLE_LIMIT_MS),
    },
  });
  return token;
}

export async function closeSession(token: string): Promise<void> {
  await withSystem((db) => db.session.deleteMany({ where: { tokenHash: hashToken(token) } }));
}

/**
 * Quem é o dono do token, ou nulo se a sessão não vale mais. Consulta o banco a cada
 * requisição: desativar pessoa, vínculo ou negócio tem efeito na hora.
 */
export function findPrincipal(token: string, now = new Date()): Promise<Principal | null> {
  return withSystem(async (db) => {
    const session = await db.session.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        membership: {
          select: {
            id: true,
            tenantId: true,
            role: true,
            professionalId: true,
            canViewAllSchedules: true,
            disabledAt: true,
            user: { select: { id: true, name: true, email: true, disabledAt: true } },
            tenant: { select: { name: true, slug: true, timezone: true, status: true } },
          },
        },
      },
    });
    if (!session || session.expiresAt <= now) return null;

    const { user, tenant, ...membership } = session.membership;
    if (user.disabledAt || membership.disabledAt || tenant.status !== "active") return null;

    await renewIfDue(db, session, now);

    return {
      tenantId: membership.tenantId,
      membershipId: membership.id,
      role: membership.role,
      professionalId: membership.professionalId,
      permissions: permissionsOf(membership),
      user: { id: user.id, name: user.name, email: user.email },
      tenant: { name: tenant.name, slug: tenant.slug, timezone: tenant.timezone },
    };
  });
}

async function renewIfDue(
  db: SystemDb,
  session: { id: string; createdAt: Date; expiresAt: Date },
  now: Date,
): Promise<void> {
  // Uso contínuo adia o vencimento, mas nunca além do limite total.
  const renewed = Math.min(
    now.getTime() + IDLE_LIMIT_MS,
    session.createdAt.getTime() + SESSION_MAX_AGE_MS,
  );
  if (renewed - session.expiresAt.getTime() < RENEW_AFTER_MS) return;
  await db.session.updateMany({
    where: { id: session.id },
    data: { expiresAt: new Date(renewed) },
  });
}
