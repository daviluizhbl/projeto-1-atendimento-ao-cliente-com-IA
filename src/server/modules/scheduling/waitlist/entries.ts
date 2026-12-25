import type { WaitlistStatus } from "@/generated/prisma/enums";
import { recordAudit, SYSTEM, type Actor } from "@/server/modules/audit/record-audit";
import type { TenantDb } from "@/server/platform/db";
import { StaleLockError } from "@/server/platform/db/errors";
import { NotFoundError } from "@/server/platform/errors";
import { publishRelease } from "../release";

/** Ainda quer um horário. `offered`: recebeu uma oferta e não respondeu. */
export const OPEN: WaitlistStatus[] = ["waiting", "offered"];

/**
 * A entrada como está agora, com a oferta pendente dela. Toda mudança em uma entrada ou nas
 * ofertas dela trava esta linha antes, para que aceitar, recusar e vencer não se cruzem.
 *
 * O cliente vem antes: quem recusa ainda vai gravar na conversa dele, e quem junta dois
 * cadastros segura os clientes enquanto espera pelas entradas.
 */
export async function lockEntry(db: TenantDb, tenantId: string, id: string) {
  const [customer] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM customers
    WHERE tenant_id = ${tenantId}::uuid AND id = (
      SELECT customer_id FROM waitlist_entries
      WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    )
    FOR KEY SHARE`;
  await db.$executeRaw`
    SELECT 1 FROM waitlist_entries
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    FOR UPDATE`;
  const entry = await db.waitlistEntry.findUnique({
    where: { tenantId_id: { tenantId, id } },
    include: { offers: { where: { status: "pending" } } },
  });
  if (!entry) throw new NotFoundError("Não encontramos esta espera.");
  if (entry.customerId !== customer?.id) throw new StaleLockError();
  const { offers, ...rest } = entry;
  return { ...rest, pendingOffer: offers.at(0) ?? null };
}

export type LockedEntry = Awaited<ReturnType<typeof lockEntry>>;

/** Encerra a espera. O horário que estava oferecido a ela passa ao próximo da lista. */
export async function closeEntry(
  db: TenantDb,
  { tenantId, id, status: before, pendingOffer }: LockedEntry,
  status: "booked" | "cancelled" | "expired",
  actor: Actor,
  now: Date,
): Promise<void> {
  await db.waitlistEntry.update({ where: { tenantId_id: { tenantId, id } }, data: { status } });
  if (pendingOffer) {
    await db.waitlistOffer.updateMany({
      where: { tenantId, id: pendingOffer.id },
      data: { status: status === "expired" ? "expired" : "declined" },
    });
    await releaseOffered(db, pendingOffer, now);
  }
  await recordAudit(db, tenantId, actor, {
    entityType: "waitlist_entry",
    entityId: id,
    action: status,
    before: { status: before },
    after: { status },
  });
}

interface OfferedTime {
  id: string;
  tenantId: string;
  professionalId: string;
  startsAt: Date;
  endsAt: Date;
}

/** O horário não ficou com quem recebeu a oferta: procurar outro interessado. */
export const releaseOffered = (
  db: TenantDb,
  { id, tenantId, professionalId, startsAt: from, endsAt: until }: OfferedTime,
  now: Date,
): Promise<void> =>
  publishRelease(
    db,
    tenantId,
    [{ professionalId, from, until, occupant: `waitlist_offer:${id}` }],
    now,
  );

/** A janela em que a pessoa queria ser atendida acabou. */
export async function expireEntry(
  db: TenantDb,
  tenantId: string,
  entryId: string,
  now: Date,
): Promise<void> {
  const entry = await lockEntry(db, tenantId, entryId);
  if (OPEN.includes(entry.status)) await closeEntry(db, entry, "expired", SYSTEM, now);
}

/** Quem não quer ou não pode mais ser avisado não tem o que esperar. Devolve se esperava. */
export async function leaveWaitlists(
  db: TenantDb,
  { tenantId, customerId }: { tenantId: string; customerId: string },
  actor: Actor,
  now: Date,
): Promise<boolean> {
  const entries = await db.waitlistEntry.findMany({
    where: { tenantId, customerId, status: { in: OPEN } },
    ...IN_LINE,
  });
  await closeEntries(db, entries, "cancelled", actor, now);
  return entries.length > 0;
}

/** Quem marcou por conta própria um horário que servia não está mais esperando. */
export async function closeSatisfiedEntries(
  db: TenantDb,
  booked: {
    tenantId: string;
    customerId: string;
    serviceId: string;
    professionalId: string;
    startsAt: Date;
    endsAt: Date;
  },
  now: Date,
): Promise<void> {
  const { tenantId, customerId, serviceId, professionalId, startsAt, endsAt } = booked;
  const entries = await db.waitlistEntry.findMany({
    where: {
      tenantId,
      customerId,
      serviceId,
      OR: [{ professionalId: null }, { professionalId }],
      status: { in: OPEN },
      earliestAt: { lte: startsAt },
      latestAt: { gte: endsAt },
    },
    ...IN_LINE,
  });
  await closeEntries(db, entries, "booked", SYSTEM, now);
}

/** A mesma ordem de quem distribui as ofertas, para que uma não espere pela outra. */
const IN_LINE = {
  orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
  select: { tenantId: true, id: true },
};

async function closeEntries(
  db: TenantDb,
  entries: { tenantId: string; id: string }[],
  status: "booked" | "cancelled",
  actor: Actor,
  now: Date,
): Promise<void> {
  for (const { tenantId, id } of entries) {
    const entry = await lockEntry(db, tenantId, id);
    if (OPEN.includes(entry.status)) await closeEntry(db, entry, status, actor, now);
  }
}
