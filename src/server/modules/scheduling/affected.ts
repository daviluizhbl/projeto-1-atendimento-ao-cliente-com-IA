import type { AppointmentStatus } from "@/generated/prisma/enums";

/**
 * Agendamento que ficou no caminho de um bloqueio ou de um turno novo. Ele continua valendo:
 * decidir se remarca, cancela ou atende assim mesmo é da equipe.
 */
export interface AffectedAppointment {
  id: string;
  professionalId: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
}

export const AFFECTED = {
  id: true,
  professionalId: true,
  startsAt: true,
  endsAt: true,
  status: true,
} as const;
