import "server-only";
import { io } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { localDayRange } from "@/lib/time";
import { describeCatalog } from "@/server/modules/catalog/public-catalog";
import { listChannels } from "@/server/modules/messaging/channels";
import {
  findPublicBusiness,
  type PublicBusiness,
} from "@/server/modules/public-page/public-business";
import { findVisitor, type Visitor } from "@/server/modules/public-page/visitor";
import { listUpcomingAppointments } from "@/server/modules/scheduling/appointments";

export type SlugParams = Promise<{ slug: string }>;

// O título e o corpo da página precisam dos dois: em cache, saem de uma busca só.
const findBusiness = cache(findPublicBusiness);
const catalogOf = cache(describeCatalog);

/**
 * O negócio deste link. Um link antigo leva ao endereço de hoje, na mesma página. As páginas
 * começam por aqui.
 */
export async function businessOf(
  params: SlugParams,
  page: "" | "/horarios" = "",
): Promise<PublicBusiness> {
  const { slug } = await params;
  // Daqui em diante há banco e relógio, que o Next não adianta: ver `current-principal.ts`.
  await io();
  const business = await findBusiness(slug);
  if (!business) notFound();
  if (business.slug !== slug) redirect(`/agendar/${business.slug}${page}`);
  return business;
}

/** O que a página mostra do negócio, e se dá para marcar por ela. */
export async function catalogFor({ tenantId }: PublicBusiness) {
  const catalog = await catalogOf(tenantId);
  const channels = await listChannels(tenantId);
  // Sem número ligado, o código que confirma o telefone não tem por onde sair.
  return { ...catalog, canConfirmPhone: channels.some(({ active }) => active) };
}

/** Quem já confirmou o telefone neste aparelho. */
export const visitorOf = async (business: PublicBusiness): Promise<Visitor | null> =>
  findVisitor(business, await headers());

/** O que essa pessoa tem marcado daqui para a frente. */
export const upcomingOf = async ({ tenantId }: PublicBusiness, visitor: Visitor | null) =>
  visitor?.customerId ? listUpcomingAppointments(tenantId, visitor.customerId) : [];

/** Até quando a página diz a verdade: o dia vira, e a visita vence. */
export function freshForMs(timezone: string, visitor: Visitor | null, now: Date): number {
  const { end: midnight } = localDayRange(now, timezone);
  const until = Math.min(midnight.getTime(), visitor?.endsAt.getTime() ?? Infinity);
  return until - now.getTime();
}
