import type { AppointmentStatus } from "@/generated/prisma/enums";

/** Um agendamento como aparece em uma lista ou no quadro da agenda. */
export interface AgendaItem {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  customerName: string | null;
  serviceName: string;
  professionalId: string;
  professionalName: string;
}

const NAME = { select: { name: true } } as const;

export const AGENDA_ITEM = {
  id: true,
  startsAt: true,
  endsAt: true,
  status: true,
  professionalId: true,
  customer: NAME,
  service: NAME,
  professional: NAME,
} as const;

interface Stored extends Omit<AgendaItem, "customerName" | "serviceName" | "professionalName"> {
  customer: { name: string | null };
  service: { name: string };
  professional: { name: string };
}

export const toAgendaItem = ({
  id,
  startsAt,
  endsAt,
  status,
  professionalId,
  customer,
  service,
  professional,
}: Stored): AgendaItem => ({
  id,
  startsAt,
  endsAt,
  status,
  professionalId,
  customerName: customer.name,
  serviceName: service.name,
  professionalName: professional.name,
});
