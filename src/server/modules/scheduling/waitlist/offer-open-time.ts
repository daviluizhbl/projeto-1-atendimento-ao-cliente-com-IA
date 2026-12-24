import { addDays, addMinutes, max, min } from "date-fns";
import { recordAudit, SYSTEM } from "@/server/modules/audit/record-audit";
import { BOOKABLE_SERVICE, type BookableService } from "@/server/modules/catalog/service-offer";
import { publish } from "@/server/modules/outbox/events";
import type { TenantDb } from "@/server/platform/db";
import { loadAgendas, lockAgendas } from "../agenda-data";
import { occupiedRange, type Agenda } from "../availability";
import { loadBusiness, type Business } from "../business";
import { datesOf, openingsWithin, type TimeWindow } from "../openings";

/** Ninguém responde a uma oferta que vence em menos tempo que isto. */
const MIN_RESPONSE_MINUTES = 5;

interface Search extends TimeWindow {
  /** Agendas em que procurar. */
  professionalIds: readonly string[];
  /** Só esta espera. Sem isto, todas as que servem, por ordem de chegada. */
  entryId?: string;
}

interface Slot {
  professionalId: string;
  startsAt: Date;
  endsAt: Date;
}

interface WaitingEntry extends TimeWindow {
  id: string;
  service: BookableService;
  professionalId: string | null;
  /** O que ela já recebeu e não quis, ou não respondeu a tempo. */
  turnedDown: readonly Slot[];
}

/**
 * Oferece horários livres a quem está esperando: a cada pessoa, por ordem de chegada, o
 * primeiro que serve a ela e que ninguém mais está avaliando.
 */
export async function offerOpenTime(
  db: TenantDb,
  tenantId: string,
  { professionalIds, entryId, ...released }: Search,
  now: Date,
): Promise<void> {
  const business = await loadBusiness(db, tenantId);
  if (!business.active) return;

  await lockAgendas(db, professionalIds);
  const providers = await findProviders(db, tenantId, professionalIds);
  // Um atendimento que usa o tempo liberado pode começar até um dia antes dele.
  const around = {
    from: max([now, addDays(released.from, -1)]),
    until: addDays(released.until, 1),
  };
  const entries = await lockWaitingEntries(db, tenantId, providers, around, entryId);
  if (entries.length === 0) return;

  const window = {
    from: min(entries.map(({ from }) => from)),
    until: max(entries.map(({ until }) => until)),
  };
  const agendas = await loadAgendas(
    db,
    business,
    professionalIds,
    datesOf(window, business.timezone),
  );
  const candidates = await withPendingOffers(db, tenantId, agendas, now);

  for (const entry of entries) {
    const suitable = candidates.filter(({ professionalId }) =>
      serves(providers, professionalId, entry),
    );
    const slot = findSlot(suitable, entry, business, now);
    if (!slot) continue;
    await createOffer(db, business, entry, slot, now);
    // O próximo da lista não recebe o mesmo horário.
    const agenda = candidates.find(({ professionalId }) => professionalId === slot.professionalId);
    agenda?.busy.push(occupiedRange(slot.startsAt.getTime(), entry.service));
  }
}

/** Que serviços do catálogo cada profissional ativo executa. */
type Providers = ReadonlyMap<string, ReadonlySet<string>>;

async function findProviders(
  db: TenantDb,
  tenantId: string,
  professionalIds: readonly string[],
): Promise<Providers> {
  const links = await db.professionalService.findMany({
    where: {
      tenantId,
      professionalId: { in: [...professionalIds] },
      professional: { active: true },
      service: { active: true },
    },
    select: { professionalId: true, serviceId: true },
  });
  const providers = new Map<string, Set<string>>();
  for (const { professionalId, serviceId } of links) {
    providers.set(professionalId, (providers.get(professionalId) ?? new Set()).add(serviceId));
  }
  return providers;
}

const serves = (providers: Providers, professionalId: string, entry: WaitingEntry): boolean =>
  (entry.professionalId ?? professionalId) === professionalId &&
  (providers.get(professionalId)?.has(entry.service.id) ?? false);

/** Quem espera algo que estas agendas podem atender, travado até o fim da transação. */
async function lockWaitingEntries(
  db: TenantDb,
  tenantId: string,
  providers: Providers,
  { from, until }: TimeWindow,
  entryId?: string,
): Promise<WaitingEntry[]> {
  const professionalIds = [...providers.keys()];
  const serviceIds = [...new Set([...providers.values()].flatMap((services) => [...services]))];
  const locked = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM waitlist_entries
    WHERE tenant_id = ${tenantId}::uuid AND status = 'waiting'
      AND service_id = ANY (${serviceIds}::uuid[])
      AND (professional_id IS NULL OR professional_id = ANY (${professionalIds}::uuid[]))
      AND earliest_at < ${until}::timestamptz AND latest_at > ${from}::timestamptz
      AND (${entryId ?? null}::uuid IS NULL OR id = ${entryId ?? null}::uuid)
    ORDER BY created_at, id
    FOR UPDATE`;

  const entries = await db.waitlistEntry.findMany({
    where: { tenantId, id: { in: locked.map(({ id }) => id) } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      professionalId: true,
      earliestAt: true,
      latestAt: true,
      service: { select: BOOKABLE_SERVICE },
      offers: { select: { professionalId: true, startsAt: true, endsAt: true } },
    },
  });
  return entries.map(({ earliestAt, latestAt, offers, ...entry }) => ({
    ...entry,
    from: max([earliestAt, from]),
    until: min([latestAt, until]),
    turnedDown: offers,
  }));
}

/** Horário oferecido e ainda sem resposta conta como ocupado, para não ir a duas pessoas. */
async function withPendingOffers(
  db: TenantDb,
  tenantId: string,
  agendas: readonly Agenda[],
  now: Date,
) {
  const pending = await db.waitlistOffer.findMany({
    where: {
      tenantId,
      professionalId: { in: agendas.map(({ professionalId }) => professionalId) },
      status: "pending",
      expiresAt: { gt: now },
    },
    select: {
      professionalId: true,
      startsAt: true,
      entry: { select: { service: { select: BOOKABLE_SERVICE } } },
    },
  });
  return agendas.map((agenda) => ({
    ...agenda,
    busy: [
      ...agenda.busy,
      ...pending
        .filter(({ professionalId }) => professionalId === agenda.professionalId)
        .map(({ startsAt, entry }) => occupiedRange(startsAt.getTime(), entry.service)),
    ],
  }));
}

function findSlot(
  agendas: readonly Agenda[],
  entry: WaitingEntry,
  business: Business,
  now: Date,
): Slot | undefined {
  // As regras do cliente, com uma folga para ele responder antes do prazo de marcar.
  const bookedBy = "customer" as const;
  const rules = {
    business,
    service: entry.service,
    bookedBy,
    now: addMinutes(now, MIN_RESPONSE_MINUTES),
  };
  // Quem não quis as 10:00 também não vai querer as 10:15 com a mesma pessoa.
  const wasTurnedDown = (slot: Slot) =>
    entry.turnedDown.some(
      (offer) =>
        offer.professionalId === slot.professionalId &&
        offer.startsAt < slot.endsAt &&
        slot.startsAt < offer.endsAt,
    );
  return openingsWithin(agendas, rules, entry)
    .flatMap(({ startsAt, professionalIds }) => {
      const endsAt = addMinutes(startsAt, entry.service.durationMinutes);
      return professionalIds.map((professionalId) => ({ professionalId, startsAt, endsAt }));
    })
    .find((slot) => !wasTurnedDown(slot));
}

async function createOffer(
  db: TenantDb,
  { tenantId, waitlistOfferMinutes }: Business,
  { id: entryId, service }: WaitingEntry,
  { professionalId, startsAt, endsAt }: Slot,
  now: Date,
): Promise<void> {
  // Depois da antecedência mínima ela nem conseguiria mais marcar.
  const expiresAt = min([
    addMinutes(now, waitlistOfferMinutes),
    addMinutes(startsAt, -service.minAdvanceMinutes),
  ]);
  const { id: offerId } = await db.waitlistOffer.create({
    data: {
      tenantId,
      entryId,
      professionalId,
      startsAt,
      endsAt,
      expiresAt,
    },
    select: { id: true },
  });
  await db.waitlistEntry.update({
    where: { tenantId_id: { tenantId, id: entryId } },
    data: { status: "offered" },
  });
  await publish(db, tenantId, [
    { type: "waitlist.offered", payload: { offerId }, subject: offerId },
    {
      type: "waitlist.offer_expired",
      payload: { offerId },
      subject: offerId,
      availableAt: expiresAt,
    },
  ]);
  await recordAudit(db, tenantId, SYSTEM, {
    entityType: "waitlist_offer",
    entityId: offerId,
    action: "offered",
    after: { entryId, professionalId, startsAt, expiresAt },
  });
}
