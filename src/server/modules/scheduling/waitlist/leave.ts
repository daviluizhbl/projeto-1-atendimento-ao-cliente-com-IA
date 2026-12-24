import type { Actor } from "@/server/modules/audit/record-audit";
import { withTenant } from "@/server/platform/db";
import { closeEntry, lockEntry, OPEN } from "./entries";
import { WaitlistEntryClosedError } from "./errors";

interface Leaving {
  tenantId: string;
  entryId: string;
  actor: Actor;
  /** Lança se quem pede não pode mexer nesta espera. */
  authorize: (entry: { customerId: string; professionalId: string | null }) => void;
}

/** Sai da lista. O horário que estava oferecido passa ao próximo. */
export function leaveWaitlist(
  { tenantId, entryId, actor, authorize }: Leaving,
  now = new Date(),
): Promise<void> {
  return withTenant(tenantId, async (db) => {
    const entry = await lockEntry(db, tenantId, entryId);
    authorize(entry);
    // Pedir de novo não é erro: a pessoa já está fora, como queria.
    if (entry.status === "cancelled") return;
    if (!OPEN.includes(entry.status)) throw new WaitlistEntryClosedError();
    await closeEntry(db, entry, "cancelled", actor, now);
  });
}
