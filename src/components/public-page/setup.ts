/** O que a página mostra do negócio. */
export interface PublicProfile {
  name: string;
  phone: string | null;
  address: string | null;
  paymentMethods: string | null;
  timezone: string;
  cancelMinNoticeMinutes: number;
  rescheduleMinNoticeMinutes: number;
}

export interface PublicService {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number;
  maxAdvanceDays: number;
  professionals: { id: string; name: string }[];
}

/** Um horário que quem está na página já tem. */
export interface UpcomingSlot {
  startsAt: Date;
  serviceId: string;
  professionalId: string;
}

/** O que as páginas do link precisam saber. */
export interface PublicSetup {
  slug: string;
  business: PublicProfile;
  /** Falso se o negócio não tem por onde mandar o código. */
  canConfirmPhone: boolean;
  /** Quem confirmou o celular neste aparelho, há menos de uma hora. */
  visitorPhone: string | null;
  /** Hoje, no calendário do negócio. */
  today: string;
}
