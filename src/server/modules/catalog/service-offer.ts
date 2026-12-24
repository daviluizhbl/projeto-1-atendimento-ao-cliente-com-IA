import { AppError } from "@/server/platform/errors";
import type { TenantDb } from "@/server/platform/db";

export interface BookableService {
  id: string;
  name: string;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
  priceCents: number;
}

export const BOOKABLE_SERVICE = {
  id: true,
  name: true,
  durationMinutes: true,
  bufferBeforeMinutes: true,
  bufferAfterMinutes: true,
  minAdvanceMinutes: true,
  maxAdvanceDays: true,
  priceCents: true,
} as const;

export interface ServiceChoice {
  serviceId: string;
  /** Nulo: quem estiver livre. */
  professionalId: string | null;
  /** Quem já tem horário marcado pode mudá-lo mesmo que o serviço tenha saído do catálogo. */
  alreadyBooked?: boolean;
}

export interface ServiceOffer {
  service: BookableService;
  /** Quem pode atender: nunca vazio. */
  professionalIds: string[];
}

export class ServiceUnavailableError extends AppError {
  constructor() {
    super(
      "service_unavailable",
      404,
      "Este serviço não está disponível. Escolha outro serviço ou outro profissional.",
    );
  }
}

/** O serviço escolhido e os profissionais ativos que o executam. */
export async function findServiceOffer(
  db: TenantDb,
  tenantId: string,
  { serviceId, professionalId, alreadyBooked = false }: ServiceChoice,
): Promise<ServiceOffer> {
  const service = await db.service.findUnique({
    where: { tenantId_id: { tenantId, id: serviceId } },
    select: { ...BOOKABLE_SERVICE, active: true },
  });
  if (!service || !(service.active || alreadyBooked)) throw new ServiceUnavailableError();

  const links = await db.professionalService.findMany({
    where: {
      tenantId,
      serviceId,
      professional: { active: true },
      ...(professionalId !== null && { professionalId }),
    },
    select: { professionalId: true },
  });
  if (links.length === 0) throw new ServiceUnavailableError();
  return { service, professionalIds: links.map((link) => link.professionalId) };
}
