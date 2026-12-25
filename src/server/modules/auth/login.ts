import type { z } from "zod";
import { withSystem } from "@/server/platform/db";
import { AccessDisabledError, InvalidCredentialsError } from "./errors";
import type { loginSchema } from "./input";
import { countLoginAttempt, forgiveLoginAttempt } from "./login-throttle";
import { passwordMatches } from "./passwords";
import { openSession } from "./sessions";

type LoginInput = z.infer<typeof loginSchema>;

/** Confere as credenciais e abre a sessão. Devolve o token do cookie. */
export async function login({ email, password }: LoginInput, ip: string): Promise<string> {
  await countLoginAttempt({ email, ip });

  const user = await withSystem((db) =>
    db.user.findUnique({
      where: { email },
      select: {
        id: true,
        passwordHash: true,
        disabledAt: true,
        memberships: {
          where: { disabledAt: null, tenant: { status: "active" } },
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { tenantId: true },
        },
      },
    }),
  );

  // Fora da transação: conferir a senha é lento de propósito e prenderia uma conexão.
  if (!(await passwordMatches(password, user?.passwordHash)) || !user) {
    throw new InvalidCredentialsError();
  }
  await forgiveLoginAttempt({ email, ip });

  const membership = user.memberships[0];
  if (user.disabledAt || !membership) throw new AccessDisabledError();

  return withSystem((db) => openSession(db, { userId: user.id, tenantId: membership.tenantId }));
}
