import "server-only";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { Permission } from "@/server/modules/auth/permissions";
import type { Principal } from "@/server/modules/auth/principal";
import { sessionCookieName } from "@/server/modules/auth/session-cookie";
import { findPrincipal } from "@/server/modules/auth/sessions";

/**
 * Quem está logado; sem sessão válida, vai para o login. Toda página do painel começa por
 * aqui. Lê cookie e banco, então só pode ser usado dentro de <Suspense>.
 */
export const currentPrincipal = cache(async (): Promise<Principal> => {
  const token = (await cookies()).get(sessionCookieName())?.value;
  // A validade da sessão depende do relógio. Sem isto, o Next tenta adiantar esta leitura numa
  // pré-renderização, onde `new Date()` é proibido, e grava um erro no log a cada acesso.
  await io();
  const principal = token ? await findPrincipal(token) : null;
  return principal ?? redirect("/login");
});

/** Quem está logado, se a página for para ele. Para os outros, ela não existe. */
export async function principalWith(permission: Permission): Promise<Principal> {
  const principal = await currentPrincipal();
  return principal.permissions.has(permission) ? principal : notFound();
}
