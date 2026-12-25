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
    return await withTenant(tenantId, work).catch((error: unknown) => {
      // Duas transações se travaram, e o banco desfez esta. Isso não diz que o horário foi
      // ocupado: com a outra já adiante, a segunda tentativa relê a agenda e descobre.
      if (postgresErrorCode(error) !== DEADLOCK) throw error;
      return withTenant(tenantId, work);
    });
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
 * chegar até ela. Se chegar, a resposta é a mesma.
 */
const lostTheSlot = (error: unknown): boolean =>
  error instanceof SlotTakenError || postgresErrorCode(error) === EXCLUSION_VIOLATION;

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
  const { professionalIds } = await findServiceOffer(db, tenantId, wish);
  await lockAgendas(db, [...professionalIds, ...also]);
  // De novo, com a agenda parada: alguém pode ter mudado o serviço, quem o executa ou uma
  // política pelo painel enquanto a trava não vinha. Quem entrou agora não está travado.
  const business = await loadBusiness(db, tenantId);
  const offer = await findServiceOffer(db, tenantId, wish);
  const locked = offer.professionalIds.filter((id) => professionalIds.includes(id));
  return { business, ...offer, professionalIds: locked };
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
