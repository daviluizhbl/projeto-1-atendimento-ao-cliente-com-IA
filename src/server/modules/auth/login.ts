import type { z } from "zod";
import { withSystem, type SystemDb } from "@/server/platform/db";
import { getLogger } from "@/server/platform/logging/logger";
import { AccessDisabledError, InvalidCredentialsError } from "./errors";
import type { loginSchema } from "./input";
import { countLoginAttempt, forgiveLoginAttempt, noteFailedAddress } from "./login-throttle";
import { passwordMatches } from "./passwords";
import { openSession } from "./sessions";

type LoginInput = z.infer<typeof loginSchema>;

/** Confere as credenciais e abre a sessão. Devolve o token do cookie. */
export async function login({ email, password }: LoginInput, ip: string): Promise<string> {
  await countLoginAttempt({ email, ip });

  const user = await withSystem((db) =>
    db.user.findUnique({ where: { email }, select: { id: true, passwordHash: true } }),
  );
  // Fora da transação: conferir a senha é lento de propósito e prenderia uma conexão.
  if (!(await passwordMatches(password, user?.passwordHash)) || !user) {
    // Sem esperar: a demora contaria, a quem tenta, que a conta existe.
    if (user) void watchForAttack(user.id, { email, ip });
    throw new InvalidCredentialsError();
  }
  await forgiveLoginAttempt({ email, ip });
  return withSystem((db) => enter(db, user));
}

async function watchForAttack(
  userId: string,
  attempt: Parameters<typeof noteFailedAddress>[0],
): Promise<void> {
  try {
    const isAttack = await noteFailedAddress(attempt);
    if (isAttack) getLogger().warn({ userId }, "conta com senha errada de muitos endereços");
  } catch (error) {
    getLogger().error({ err: error, userId }, "não deu para anotar de onde veio a senha errada");
  }
}

/** Abre a sessão no vínculo mais antigo que ainda vale, com os dados deste momento. */
async function enter(
  db: SystemDb,
  { id, passwordHash }: { id: string; passwordHash: string },
): Promise<string> {
  // A senha pode ter sido trocada enquanto esta era conferida. A troca encerra as sessões
  // abertas, e a que nascesse agora escaparia. O banco só deixa travar a conta que tem um
  // pedido de senha em aberto, e é só a dela que pode estar mudando neste instante.
  await db.$queryRaw`SELECT 1 FROM users WHERE id = ${id}::uuid FOR SHARE`;
  const user = await db.user.findUnique({
    where: { id },
    select: {
      passwordHash: true,
      disabledAt: true,
      memberships: {
        where: { disabledAt: null, tenant: { status: "active" } },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { tenantId: true },
      },
    },
  });
  if (user?.passwordHash !== passwordHash) throw new InvalidCredentialsError();

  const membership = user.memberships[0];
  if (user.disabledAt || !membership) throw new AccessDisabledError();
  return openSession(db, { userId: id, tenantId: membership.tenantId });
}
