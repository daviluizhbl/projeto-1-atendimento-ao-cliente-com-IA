import type { WaitlistStatus } from "@/generated/prisma/enums";
import { withTenant } from "@/server/platform/db";
import { OPEN } from "./entries";

interface Named {
  id: string;
  name: string;
}

export interface WaitlistItem {
  id: string;
  status: WaitlistStatus;
  /** Com o preço de agora, que é o que vale ao aceitar. */
  service: Named & { priceCents: number };
  /** Nulo: qualquer profissional. */
  professional: Named | null;
  from: Date;
  until: Date;
  /** Horário que ainda dá para aceitar ou recusar. */
  offer: {
    id: string;
    professional: Named;
    startsAt: Date;
    endsAt: Date;
    expiresAt: Date;
  } | null;
  customer: { id: string; name: string | null };
}

interface WaitlistFilter {
  customerId?: string;
  /** Só quem espera por este profissional. Nulo ou ausente: todo mundo. */
  professionalId?: string | null;
}

/** Quem está esperando, por ordem de chegada. */
export function listWaitlist(
  tenantId: string,
  { customerId, professionalId }: WaitlistFilter = {},
  now = new Date(),
): Promise<WaitlistItem[]> {
  const named = { select: { id: true, name: true } };
  return withTenant(tenantId, async (db) => {
    const entries = await db.waitlistEntry.findMany({
      where: {
        tenantId,
        status: { in: OPEN },
        ...(customerId && { customerId }),
        ...(professionalId && { professionalId }),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        status: true,
        earliestAt: true,
        latestAt: true,
        service: { select: { ...named.select, priceCents: true } },
        professional: named,
        customer: named,
        offers: {
          where: { status: "pending", expiresAt: { gt: now } },
          select: { id: true, professional: named, startsAt: true, endsAt: true, expiresAt: true },
        },
      },
    });
    return entries.map(({ earliestAt: from, latestAt: until, offers, ...entry }) => ({
      ...entry,
      from,
      until,
      offer: offers.at(0) ?? null,
    }));
  });
}
