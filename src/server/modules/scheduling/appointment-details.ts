import type { AppointmentSource } from "@/generated/prisma/enums";
import { findDestination } from "@/server/modules/messaging/send-message";
import { withTenant } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";
import { SUMMARY, type AppointmentSummary } from "./appointments";
import type { AppointmentChange } from "./cancel";
import type { DateSpan } from "./agenda-data";
import type { BookedBy, Opening } from "./openings";
import { searchOpenings } from "./search-openings";

/** Um agendamento para quem vai decidir o que fazer com ele. */
export interface AppointmentDetails extends AppointmentSummary {
  source: AppointmentSource;
  createdAt: Date;
  customer: {
    id: string;
    name: string | null;
    phone: string | null;
    /** Os dados dele foram apagados: já não há cadastro para abrir. */
    wasErased: boolean;
  };
  /** Se há por onde avisar o cliente do que a equipe fizer com o horário. */
  canNotify: boolean;
}

type Target = Pick<AppointmentChange, "tenantId" | "appointmentId" | "authorize">;

export function getAppointment({
  tenantId,
  appointmentId: id,
  authorize,
}: Target): Promise<AppointmentDetails> {
  return withTenant(tenantId, async (db) => {
    const appointment = await db.appointment.findUnique({
      where: { tenantId_id: { tenantId, id } },
      select: {
        ...SUMMARY,
        source: true,
        createdAt: true,
        customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            whatsappUserId: true,
            anonymizedAt: true,
          },
        },
      },
    });
    if (!appointment) throw new NotFoundError("Não encontramos este agendamento.");
    const { customer, professional } = appointment;
    authorize({ customerId: customer.id, professionalId: professional.id });
    const { id: customerId, name, phone, anonymizedAt } = customer;
    const destination = await findDestination(db, tenantId, customer);
    return {
      ...appointment,
      customer: { id: customerId, name, phone, wasErased: anonymizedAt !== null },
      canNotify: destination !== null,
    };
  });
}

interface Move extends DateSpan {
  bookedBy: BookedBy;
  /** Sem valor, continua com quem já ia atender. Nulo: quem estiver livre. */
  professionalId?: string | null;
}

/** Para onde o agendamento pode ir. O horário que ele ocupa hoje conta como livre. */
export async function searchMoves(
  target: Target,
  { professionalId, ...search }: Move,
  now = new Date(),
): Promise<Opening[]> {
  const { id, startsAt, service, professional } = await getAppointment(target);
  return searchOpenings(
    target.tenantId,
    {
      ...search,
      serviceId: service.id,
      professionalId: professionalId === undefined ? professional.id : professionalId,
      alreadyBooked: true,
      moving: { id, startsAt, professionalId: professional.id },
    },
    now,
  );
}
