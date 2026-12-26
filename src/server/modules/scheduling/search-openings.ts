import { addDaysToDate, localDate } from "@/lib/time";
import { findServiceOffer, type ServiceChoice } from "@/server/modules/catalog/service-offer";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { loadAgendas, type DateSpan } from "./agenda-data";
import { loadBusiness, type Business } from "./business";
import { SameSlotError } from "./errors";
import { chooseHost, listOpenings, nearestOpenings, type BookedBy, type Opening } from "./openings";

const MAX_ALTERNATIVES = 5;
const ALTERNATIVE_DAYS = 7;

export interface SlotWish extends ServiceChoice {
  startsAt: Date;
  bookedBy: BookedBy;
  /** O agendamento que vai sair do lugar: o horário dele conta como livre. */
  moving?: { id: string; startsAt: Date; professionalId: string };
}

/** Os horários livres do serviço no período, para quem vai escolher um. */
export function searchOpenings(
  tenantId: string,
  { from, to, ...choice }: Omit<SlotWish, "startsAt"> & DateSpan,
  now = new Date(),
): Promise<Opening[]> {
  return withTenant(tenantId, async (db) =>
    findOpenings(db, await loadBusiness(db, tenantId), choice, { from, to }, now),
  );
}

/** Quem atenderia no horário. Se ninguém, os livres mais próximos. */
export type SlotCheck = { host: { id: string; name: string } } | { alternatives: Opening[] };

/**
 * Se dá para marcar neste horário agora, para montar o resumo que o cliente confirma. Não
 * reserva nada: quem decide é a transação que marca.
 */
export function checkSlot(tenantId: string, wish: SlotWish, now = new Date()): Promise<SlotCheck> {
  const { startsAt, bookedBy, moving } = wish;
  return withTenant(tenantId, async (db) => {
    const business = await loadBusiness(db, tenantId);
    const { service, professionalIds } = await findServiceOffer(db, tenantId, wish);
    const date = localDate(startsAt, business.timezone);
    const span = { from: date, to: date };
    const agendas = await loadAgendas(db, business, professionalIds, span, moving?.id);
    const id = chooseHost(agendas, { business, service, bookedBy, now }, startsAt);
    if (id === null) return { alternatives: await findAlternatives(db, business, wish, now) };

    const staysPut = startsAt.getTime() === moving?.startsAt.getTime();
    if (staysPut && id === moving?.professionalId) throw new SameSlotError();
    const host = await db.professional.findUniqueOrThrow({
      where: { tenantId_id: { tenantId, id } },
      select: { id: true, name: true },
    });
    return { host };
  });
}

/** Os horários livres mais próximos do desejado, até uma semana antes ou depois dele. */
export async function findAlternatives(
  db: TenantDb,
  business: Business,
  { startsAt, ...choice }: SlotWish,
  now: Date,
): Promise<Opening[]> {
  const date = localDate(startsAt, business.timezone);
  const around = {
    from: addDaysToDate(date, -ALTERNATIVE_DAYS),
    to: addDaysToDate(date, ALTERNATIVE_DAYS),
  };
  const openings = await findOpenings(db, business, choice, around, now);
  return nearestOpenings(openings, startsAt, MAX_ALTERNATIVES);
}

async function findOpenings(
  db: TenantDb,
  business: Business,
  { bookedBy, moving, ...choice }: Omit<SlotWish, "startsAt">,
  span: DateSpan,
  now: Date,
): Promise<Opening[]> {
  const { service, professionalIds } = await findServiceOffer(db, business.tenantId, choice);
  const agendas = await loadAgendas(db, business, professionalIds, span, moving?.id);
  const openings = listOpenings(agendas, { business, service, bookedBy, now }, span);
  return moving ? withoutCurrentPlace(openings, moving) : openings;
}

/** Ficar onde já está não é uma opção; trocar só quem atende, na mesma hora, é. */
const withoutCurrentPlace = (
  openings: Opening[],
  { startsAt, professionalId }: NonNullable<SlotWish["moving"]>,
): Opening[] =>
  openings.flatMap((opening) => {
    if (opening.startsAt.getTime() !== startsAt.getTime()) return [opening];
    const professionalIds = opening.professionalIds.filter((id) => id !== professionalId);
    return professionalIds.length > 0 ? [{ ...opening, professionalIds }] : [];
  });
