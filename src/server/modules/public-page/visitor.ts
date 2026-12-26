import type { Actor } from "@/server/modules/audit/record-audit";
import { findCustomerByPhone } from "@/server/modules/customers/resolve-customer";
import { sha256 } from "@/server/platform/crypto";
import { withTenant } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import { readCookie, serializeCookie } from "@/server/platform/http/cookies";
import type { PublicBusiness } from "./public-business";

/** Curta: basta para marcar ou mudar um horário, e o aparelho pode não ser da pessoa. */
export const VISIT_MS = 60 * 60 * 1000;

/** Quem provou ser dono de um telefone, para um negócio e por pouco tempo. */
export interface Visitor {
  /** O mesmo em toda visita desta pessoa. Vem do telefone (`visitorIdOf`), e some com ele. */
  id: string;
  phone: string;
  /** Nulo para quem ainda não tem cadastro no negócio. */
  customerId: string | null;
  /** Quando será preciso confirmar o telefone de novo. */
  endsAt: Date;
}

export const visitorIdOf = (phone: string): string => sha256(phone);

/** Um cookie por negócio: confirmar o telefone em um não desfaz a visita ao outro. */
const cookieFor = (slug: string): string => `agendaia_customer_${slug}`;

export const visitorCookie = ({ slug }: PublicBusiness, token: string): string =>
  serializeCookie(cookieFor(slug), token, VISIT_MS / 1000);

export const expiredVisitorCookie = ({ slug }: PublicBusiness): string =>
  serializeCookie(cookieFor(slug), "", 0);

/** Encerra a visita: quem pegar o aparelho depois não marca nem vê nada em nome da pessoa. */
export async function endVisit(
  { tenantId, slug }: PublicBusiness,
  headers: Headers,
  now = new Date(),
): Promise<void> {
  const token = readCookie(headers, cookieFor(slug));
  if (!token) return;
  await withTenant(tenantId, (db) =>
    db.phoneVerification.updateMany({
      where: { tenantId, sessionTokenHash: sha256(token), sessionExpiresAt: { gt: now } },
      data: { sessionExpiresAt: now },
    }),
  );
}

export async function findVisitor(
  { tenantId, slug }: PublicBusiness,
  headers: Headers,
  now = new Date(),
): Promise<Visitor | null> {
  const token = readCookie(headers, cookieFor(slug));
  if (!token) return null;
  return withTenant(tenantId, async (db) => {
    const verification = await db.phoneVerification.findFirst({
      where: { tenantId, sessionTokenHash: sha256(token), sessionExpiresAt: { gt: now } },
      select: { phone: true, sessionExpiresAt: true },
    });
    if (!verification?.sessionExpiresAt) return null;
    const { phone, sessionExpiresAt: endsAt } = verification;
    const customerId = await findCustomerByPhone(db, tenantId, phone);
    return { id: visitorIdOf(phone), phone, customerId, endsAt };
  });
}

/** Como a pessoa aparece na auditoria. */
export const actorOf = ({ customerId }: Visitor): Actor => ({ type: "customer", id: customerId });

/** O que é de outro cliente não existe para quem pergunta: dizer que existe já vaza. */
export const mustOwn =
  (visitor: Visitor) =>
  ({ customerId }: { customerId: string }): void => {
    if (customerId !== visitor.customerId) throw new NotFoundError();
  };
