import { addDays, addMinutes, max } from "date-fns";
import { localDate } from "@/lib/time";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { findServiceOffer } from "@/server/modules/catalog/service-offer";
import { resolveCustomer, type CustomerChoice } from "@/server/modules/customers/resolve-customer";
import { publish } from "@/server/modules/outbox/events";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { ValidationError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import { loadAgendas, lockAgendas } from "../agenda-data";
import { rulesFor } from "../appointments";
import { loadBusiness } from "../business";
import {
  datesOf,
  lastBookableDate,
  openingsWithin,
  type BookingRules,
  type TimeWindow,
} from "../openings";
import { OPEN } from "./entries";
import {
  AlreadyWaitingError,
  CustomerUnreachableError,
  SlotsAvailableError,
  TooManyWaitsError,
} from "./errors";

const MAX_WINDOW_DAYS = 31;
const MAX_ALTERNATIVES = 5;
/** Um telefone confirmado não pode ocupar a fila inteira. A equipe não tem este teto. */
const MAX_OPEN_WAITS = 5;

export interface WaitlistRequest extends TimeWindow {
  tenantId: string;
  actor: Actor;
  serviceId: string;
  /** Nulo: qualquer profissional. */
  professionalId: string | null;
  /** Quem vai esperar. */
  customer: CustomerChoice;
}

/**
 * Entra na lista de espera por um horário entre `from` e `until`. Se já houver um livre,
 * recusa e o mostra: ninguém fica esperando pelo que pode marcar agora.
 */
export function joinWaitlist(
  wait: WaitlistRequest,
  key: RequestKey,
  now = new Date(),
): Promise<string> {
  const { tenantId, serviceId, professionalId, from, until, customer } = wait;
  const request = { serviceId, professionalId, from, until, customer };
  return withTenant(tenantId, (db) =>
    runOnce(db, { tenantId, ...key, request }, now, () => join(db, wait, now)),
  );
}

async function join(db: TenantDb, request: WaitlistRequest, now: Date): Promise<string> {
  const { tenantId, serviceId, professionalId, until, actor } = request;
  const business = await loadBusiness(db, tenantId);
  const { service, professionalIds } = await findServiceOffer(db, tenantId, request);
  const rules: BookingRules = { business, service, bookedBy: "customer", now };
  const window = { from: max([request.from, now]), until };
  requireReasonableWindow(window, rules);

  // Um horário liberado neste instante ou aparece na busca abaixo, ou é procurado para esta
  // espera quando o worker processar a liberação: ele pega a mesma trava.
  await lockAgendas(db, professionalIds);
  const agendas = await loadAgendas(
    db,
    business,
    professionalIds,
    datesOf(window, business.timezone),
  );
  const openings = openingsWithin(agendas, rules, window);
  if (openings.length > 0) throw new SlotsAvailableError(openings.slice(0, MAX_ALTERNATIVES));

  const customerId = await resolveCustomer(db, tenantId, request.customer);
  await requireRoomToWait(db, { tenantId, actor, customerId, serviceId, ...window });

  const { id } = await db.waitlistEntry.create({
    data: {
      tenantId,
      customerId,
      serviceId,
      professionalId,
      earliestAt: window.from,
      latestAt: window.until,
    },
    select: { id: true },
  });
  await publish(db, tenantId, [
    {
      type: "waitlist.entry_expired",
      payload: { entryId: id },
      subject: id,
      availableAt: window.until,
    },
  ]);
  await recordAudit(
    db,
    tenantId,
    actor.type === "customer" ? { ...actor, id: customerId } : actor,
    {
      entityType: "waitlist_entry",
      entityId: id,
      action: "joined",
      after: { customerId, serviceId, professionalId, ...window },
    },
  );
  return id;
}

/** Janela em que cabe o atendimento, que não prende a agenda e que o cliente pode marcar. */
function requireReasonableWindow({ from, until }: TimeWindow, rules: BookingRules): void {
  const lastDate = lastBookableDate(rules);
  const problem =
    addMinutes(from, rules.service.durationMinutes) > until
      ? "O período é menor que a duração do serviço."
      : until > addDays(from, MAX_WINDOW_DAYS)
        ? `Escolha um período de até ${MAX_WINDOW_DAYS} dias.`
        : localDate(until, rules.business.timezone) > lastDate
          ? `Este serviço só pode ser marcado até ${lastDate.split("-").reverse().join("/")}.`
          : null;
  if (problem) throw new ValidationError({ until: [problem] });
}

/** Duas esperas pelo mesmo atendimento renderiam duas ofertas à mesma pessoa. */
async function requireRoomToWait(
  db: TenantDb,
  wait: TimeWindow & { tenantId: string; actor: Actor; customerId: string; serviceId: string },
): Promise<void> {
  const { tenantId, actor, customerId, serviceId, from, until } = wait;
  // Dois pedidos simultâneos do mesmo cliente: o segundo só procura depois do primeiro gravar.
  const [customer] = await db.$queryRaw<{ reachable: boolean }[]>`
    SELECT num_nonnulls(phone, whatsapp_user_id) > 0 AND opted_out_at IS NULL AS reachable
    FROM customers
    WHERE tenant_id = ${tenantId}::uuid AND id = ${customerId}::uuid
    FOR NO KEY UPDATE`;
  if (!customer?.reachable) throw new CustomerUnreachableError();

  const open = { tenantId, customerId, status: { in: OPEN } };
  const same = await db.waitlistEntry.count({
    where: { ...open, serviceId, earliestAt: { lt: until }, latestAt: { gt: from } },
  });
  if (same > 0) throw new AlreadyWaitingError();
  const all = await db.waitlistEntry.count({ where: open });
  if (rulesFor(actor) === "customer" && all >= MAX_OPEN_WAITS) throw new TooManyWaitsError();
}
