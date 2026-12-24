import { localDate } from "@/lib/time";
import { findServiceOffer, type ServiceOffer } from "@/server/modules/catalog/service-offer";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { postgresErrorCode } from "@/server/platform/db/errors";
import { loadAgendas, lockAgendas } from "./agenda-data";
import { loadBusiness, type Business } from "./business";
import { SlotUnavailableError } from "./errors";
import { chooseHost } from "./openings";
import { findAlternatives, type SlotWish } from "./search-openings";

/** Ninguém pode atender no horário pedido. Só circula aqui dentro, para desfazer a transação. */
class SlotTakenError extends Error {
  override readonly name = "SlotTakenError";
}

const EXCLUSION_VIOLATION = "23P01";
const DEADLOCK = "40P01";

/**
 * Executa uma escrita que disputa um horário. Quem perde a disputa recebe os horários livres
 * mais próximos, buscados em outra transação: a primeira já foi desfeita por inteiro.
 */
export async function claimSlot<T>(
  tenantId: string,
  wish: SlotWish,
  now: Date,
  work: (db: TenantDb) => Promise<T>,
): Promise<T> {
  try {
    return await withTenant(tenantId, work);
  } catch (error) {
    if (!lostTheSlot(error)) throw error;
    const alternatives = await withTenant(tenantId, async (db) =>
      findAlternatives(db, await loadBusiness(db, tenantId), wish, now),
    );
    throw new SlotUnavailableError(alternatives, { cause: error });
  }
}

/**
 * A constraint é a última barreira: com a trava e a releitura da agenda, ninguém deveria
 * chegar até ela. Se chegar, ou se duas transações se travarem, a resposta é a mesma.
 */
function lostTheSlot(error: unknown): boolean {
  const code = postgresErrorCode(error);
  return error instanceof SlotTakenError || code === EXCLUSION_VIOLATION || code === DEADLOCK;
}

export interface Place extends ServiceOffer {
  business: Business;
}

/** Trava as agendas de quem pode atender. `also` é a agenda que a escrita vai liberar. */
export async function lockPlace(
  db: TenantDb,
  tenantId: string,
  wish: SlotWish,
  also: readonly string[] = [],
): Promise<Place> {
  const business = await loadBusiness(db, tenantId);
  const offer = await findServiceOffer(db, tenantId, wish);
  await lockAgendas(db, [...offer.professionalIds, ...also]);
  return { business, ...offer };
}

/** Relê a agenda, agora parada, e escolhe quem atende. */
export async function assignHost(
  db: TenantDb,
  { business, service, professionalIds }: Place,
  { startsAt, bookedBy }: SlotWish,
  now: Date,
): Promise<string> {
  const date = localDate(startsAt, business.timezone);
  const agendas = await loadAgendas(db, business, professionalIds, { from: date, to: date });
  const host = chooseHost(agendas, { business, service, bookedBy, now }, startsAt);
  if (host === null) throw new SlotTakenError();
  return host;
}
