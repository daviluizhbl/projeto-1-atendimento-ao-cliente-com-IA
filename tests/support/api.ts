import { addDaysToDate, localDate } from "@/lib/time";
import { visitorCookie } from "@/server/modules/public-page/visitor";
import { createToken, sha256 } from "@/server/platform/crypto";
import { addMinutes, adminDb, createMember, uniquePhone, type BusinessFixture } from "./fixtures";
import { sessionCookieFor } from "./http";
import { at } from "./scheduling";

// As rotas usam o relógio de verdade: os horários destes testes ficam sempre no futuro.

/** Depois de amanhã, com folga para toda antecedência mínima. */
export const DAY = addDaysToDate(localDate(new Date(), "America/Sao_Paulo"), 2);

/** "10:30" de depois de amanhã, no formato que a API recebe e devolve. */
export const slot = (clock: string, date = DAY): string => at(clock, date).toISOString();

/** Alguém da equipe com sessão aberta. Devolve o cookie. */
export async function signIn(
  tenantId: string,
  options?: Parameters<typeof createMember>[1],
): Promise<string> {
  const { user } = await createMember(tenantId, options);
  return sessionCookieFor(user.email);
}

/** Alguém que já confirmou o telefone na página pública do negócio. */
export async function visit({ tenantId, tenant }: BusinessFixture, phone = uniquePhone()) {
  const token = createToken();
  const now = new Date();
  await adminDb.phoneVerification.create({
    data: {
      tenantId,
      phone,
      codeHash: "não importa",
      expiresAt: now,
      consumedAt: now,
      sessionTokenHash: sha256(token),
      sessionExpiresAt: addMinutes(now, 60),
    },
  });
  const setCookie = visitorCookie({ tenantId, slug: tenant.slug, name: tenant.name }, token);
  return { phone, cookie: setCookie.split(";")[0] ?? "", params: { slug: tenant.slug } };
}
