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
  service: Named;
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

/** Quem está esperando, por ordem de chegada. */
export function listWaitlist(
  tenantId: string,
  filter: { customerId?: string; professionalId?: string } = {},
  now = new Date(),
): Promise<WaitlistItem[]> {
  const named = { select: { id: true, name: true } };
  return withTenant(tenantId, async (db) => {
    const entries = await db.waitlistEntry.findMany({
      where: { tenantId, status: { in: OPEN }, ...filter },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        status: true,
        earliestAt: true,
        latestAt: true,
        service: named,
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
