import { addDaysToDate, localDate } from "@/lib/time";
import { findServiceOffer, type ServiceChoice } from "@/server/modules/catalog/service-offer";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { loadAgendas, type DateSpan } from "./agenda-data";
import { loadBusiness, type Business } from "./business";
import { listOpenings, nearestOpenings, type BookedBy, type Opening } from "./openings";

const MAX_ALTERNATIVES = 5;
const ALTERNATIVE_DAYS = 7;

export interface SlotWish extends ServiceChoice {
  startsAt: Date;
  bookedBy: BookedBy;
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
  { bookedBy, ...choice }: Omit<SlotWish, "startsAt">,
  span: DateSpan,
  now: Date,
): Promise<Opening[]> {
  const { service, professionalIds } = await findServiceOffer(db, business.tenantId, choice);
  const agendas = await loadAgendas(db, business, professionalIds, span);
  return listOpenings(agendas, { business, service, bookedBy, now }, span);
}
