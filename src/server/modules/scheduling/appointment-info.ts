import type { AppointmentInfo } from "@/server/modules/messaging/provider";

/** O que as mensagens sobre um agendamento precisam saber dele. */
export const APPOINTMENT_INFO = {
  id: true,
  status: true,
  startsAt: true,
  service: { select: { name: true } },
  professional: { select: { name: true } },
  customer: { select: { phone: true, whatsappUserId: true, optedOutAt: true } },
  tenant: { select: { name: true, timezone: true, status: true } },
} as const;

interface Described {
  startsAt: Date;
  service: { name: string };
  professional: { name: string };
  tenant: { name: string; timezone: string };
}

export const infoOf = ({
  startsAt,
  service,
  professional,
  tenant,
}: Described): AppointmentInfo => ({
  businessName: tenant.name,
  timezone: tenant.timezone,
  serviceName: service.name,
  professionalName: professional.name,
  startsAt,
});
