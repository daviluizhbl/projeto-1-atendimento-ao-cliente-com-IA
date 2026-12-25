import { randomUUID } from "node:crypto";
import { instantAt } from "@/lib/time";
import type { Actor } from "@/server/modules/audit/record-audit";
import { bookAppointment, type Booking } from "@/server/modules/scheduling/book";
import { adminDb, type OpenBusinessFixture } from "./fixtures";

/** Segunda-feira, 09:00 em São Paulo. As regras de agenda recebem este relógio nos testes. */
export const NOW = new Date("2027-03-01T12:00:00Z");
export const TODAY = "2027-03-01";
export const THURSDAY = "2027-03-04";

/** "10:30" no relógio de São Paulo, na data informada. */
export function at(clock: string, date = THURSDAY): Date {
  const [hours = 0, minutes = 0] = clock.split(":").map(Number);
  return instantAt(date, hours * 60 + minutes, "America/Sao_Paulo");
}

/** Um pedido novo, que não se confunde com nenhum outro. */
export const newRequest = () => ({ scope: "teste", key: randomUUID() });

export const customerActor = (id: string | null = null): Actor => ({ type: "customer", id });
export const staffActor = (id: string = randomUUID()): Actor => ({ type: "user", id });

/** Um cliente marcando com qualquer profissional na quinta às 10:00, salvo indicação. */
export const bookingFor = (
  { tenantId, service, customer }: OpenBusinessFixture,
  overrides: Partial<Booking> = {},
): Booking => ({
  tenantId,
  actor: customerActor(),
  source: "public_page",
  serviceId: service.id,
  professionalId: null,
  startsAt: at("10:00"),
  customer: { id: customer.id },
  ...overrides,
});

export const bookFor = (
  business: OpenBusinessFixture,
  overrides: Partial<Booking> = {},
  now = NOW,
) => bookAppointment(bookingFor(business, overrides), newRequest(), now);

/** O que ficou gravado, em ordem de criação. */
export const storedAppointments = (tenantId: string) =>
  adminDb.appointment.findMany({ where: { tenantId }, orderBy: { id: "asc" } });

export const storedEvents = (tenantId: string, type?: string) =>
  adminDb.outboxEvent.findMany({
    where: { tenantId, type },
    orderBy: { sequence: "asc" },
    // É bigint, que o JSON não escreve.
    omit: { sequence: true },
  });

/** Quem não pode mexer no agendamento é barrado na rota; aqui o acesso já foi conferido. */
export const allowed = () => {};
