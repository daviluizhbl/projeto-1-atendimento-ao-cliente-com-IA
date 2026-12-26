import { addMinutes } from "date-fns";
import type { AppointmentSource, AppointmentStatus } from "@/generated/prisma/enums";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import type { BookableService } from "@/server/modules/catalog/service-offer";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { StaleLockError } from "@/server/platform/db/errors";
import { NotFoundError } from "@/server/platform/errors";
import { MINUTE_MS, occupiedRange } from "./availability";
import {
  AppointmentNotActiveError,
  TooLateToChangeError,
  TooManyAppointmentsError,
} from "./errors";
import type { BookedBy } from "./openings";
import { scheduleReminders } from "./reminders";
import { closeSatisfiedEntries } from "./waitlist/entries";

/** O que se conta sobre um agendamento a quem mexeu nele. */
export interface AppointmentSummary {
  id: string;
  status: AppointmentStatus;
  startsAt: Date;
  endsAt: Date;
  priceCents: number;
  service: { id: string; name: string };
  professional: { id: string; name: string };
}

export const SUMMARY = {
  id: true,
  status: true,
  startsAt: true,
  endsAt: true,
  priceCents: true,
  service: { select: { id: true, name: true } },
  professional: { select: { id: true, name: true } },
} as const;

/** Ainda vão acontecer: podem ser remarcados e cancelados. */
export const ACTIVE: AppointmentStatus[] = ["pending_confirmation", "confirmed"];

export const isActive = (status: AppointmentStatus): boolean => ACTIVE.includes(status);

/** Só gente da equipe passa por cima da grade e dos prazos do negócio. */
export const rulesFor = (actor: Actor): BookedBy => (actor.type === "user" ? "staff" : "customer");

/** O que gravar na transação que muda o agendamento, para que um não valha sem o outro. */
export type Afterwards = (db: TenantDb, appointment: AppointmentSummary) => Promise<void>;

/** Fecha uma mudança: devolve o agendamento como ficou, e grava antes o que entra junto. */
export async function finishChange(
  db: TenantDb,
  tenantId: string,
  id: string,
  afterwards?: Afterwards,
): Promise<AppointmentSummary> {
  const where = { tenantId_id: { tenantId, id } };
  const appointment = await db.appointment.findUniqueOrThrow({ where, select: SUMMARY });
  await afterwards?.(db, appointment);
  return appointment;
}

/** Os próximos horários de um cliente. */
const upcoming = (tenantId: string, customerId: string, now: Date) => ({
  tenantId,
  customerId,
  status: { in: ACTIVE },
  startsAt: { gt: now },
});

export const listUpcomingAppointments = (
  tenantId: string,
  customerId: string,
  now = new Date(),
): Promise<AppointmentSummary[]> =>
  withTenant(tenantId, (db) =>
    db.appointment.findMany({
      where: upcoming(tenantId, customerId, now),
      orderBy: { startsAt: "asc" },
      select: SUMMARY,
    }),
  );

const MAX_UPCOMING = 10;

/**
 * Um telefone confirmado não pode tomar a agenda inteira. A equipe não tem este teto. Ele é
 * aproximado: pedidos simultâneos em agendas diferentes não veem um ao outro.
 */
export async function requireFewUpcoming(
  db: TenantDb,
  tenantId: string,
  customerId: string,
  now: Date,
): Promise<void> {
  const count = await db.appointment.count({ where: upcoming(tenantId, customerId, now) });
  if (count >= MAX_UPCOMING) throw new TooManyAppointmentsError();
}

export async function findAppointment(db: TenantDb, tenantId: string, id: string) {
  const appointment = await db.appointment.findUnique({ where: { tenantId_id: { tenantId, id } } });
  if (!appointment) throw new NotFoundError("Não encontramos este agendamento.");
  return appointment;
}

/**
 * O agendamento como está agora, sem que ninguém mais o altere até o fim da transação.
 *
 * O cliente vem antes: quem junta dois cadastros segura os clientes enquanto espera pelos
 * agendamentos. NO KEY UPDATE desde já, porque a mesma transação pode gravar um PARAR: pedir mais
 * força depois travaria com quem está mudando o cadastro.
 */
export async function lockAppointment(db: TenantDb, tenantId: string, id: string) {
  const [customer] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM customers
    WHERE tenant_id = ${tenantId}::uuid AND id = (
      SELECT customer_id FROM appointments
      WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    )
    FOR NO KEY UPDATE`;
  await db.$executeRaw`
    SELECT 1 FROM appointments
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    FOR UPDATE`;
  const appointment = await findAppointment(db, tenantId, id);
  if (appointment.customerId !== customer?.id) throw new StaleLockError();
  return appointment;
}

/** O encerrado não muda mais, e o cliente precisa avisar com a antecedência do negócio. */
export function requireChangeable(
  appointment: { status: AppointmentStatus; startsAt: Date },
  actor: Actor,
  minNoticeMinutes: number,
  now: Date,
): void {
  if (!isActive(appointment.status)) throw new AppointmentNotActiveError();
  const notice = appointment.startsAt.getTime() - now.getTime();
  if (rulesFor(actor) === "customer" && notice < minNoticeMinutes * MINUTE_MS) {
    throw new TooLateToChangeError(minNoticeMinutes);
  }
}

export interface NewAppointment {
  tenantId: string;
  service: BookableService;
  professionalId: string;
  customerId: string;
  startsAt: Date;
  status: AppointmentStatus;
  source: AppointmentSource;
  /** O combinado ao marcar. Não acompanha o serviço nem muda ao remarcar. */
  priceCents: number;
  rescheduledFromId?: string;
}

/**
 * Grava o agendamento, os lembretes e a auditoria, e encerra a espera de quem aguardava por
 * ele. Quem chama já travou a agenda.
 */
export async function createAppointment(
  db: TenantDb,
  actor: Actor,
  { service, ...appointment }: NewAppointment,
  now: Date,
): Promise<string> {
  const { tenantId, professionalId, customerId, startsAt, status, rescheduledFromId } = appointment;
  const serviceId = service.id;
  const endsAt = addMinutes(startsAt, service.durationMinutes);
  const occupied = occupiedRange(startsAt.getTime(), service);
  const { id } = await db.appointment.create({
    data: {
      ...appointment,
      serviceId,
      endsAt,
      blockedFrom: new Date(occupied.start),
      blockedUntil: new Date(occupied.end),
    },
    select: { id: true },
  });
  await scheduleReminders(db, { tenantId, id, startsAt }, now);
  const booked = { tenantId, customerId, serviceId, professionalId, startsAt, endsAt };
  await closeSatisfiedEntries(db, booked, now);
  await recordAudit(db, tenantId, actor, {
    entityType: "appointment",
    entityId: id,
    action: "booked",
    after: { status, startsAt, professionalId, serviceId, customerId, rescheduledFromId },
  });
  return id;
}
