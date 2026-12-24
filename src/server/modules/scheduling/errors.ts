import { AppError } from "@/server/platform/errors";
import type { Opening } from "./openings";

/** Ocupado, fora do expediente ou fora da antecedência: para quem pediu, dá no mesmo. */
export class SlotUnavailableError extends AppError {
  constructor(
    readonly alternatives: Opening[],
    options?: ErrorOptions,
  ) {
    super("slot_unavailable", 409, "Este horário não está disponível.", options);
  }

  override get details() {
    return { alternatives: this.alternatives };
  }
}

export class AppointmentNotActiveError extends AppError {
  constructor() {
    super("appointment_not_active", 409, "Este agendamento já foi encerrado.");
  }
}

export class TooLateToChangeError extends AppError {
  constructor(readonly minNoticeMinutes: number) {
    super(
      "too_late_to_change",
      409,
      "O prazo para mudar este agendamento pela internet já passou. Fale com o estabelecimento.",
    );
  }

  override get details() {
    return { minNoticeMinutes: this.minNoticeMinutes };
  }
}

export class TooManyAppointmentsError extends AppError {
  constructor() {
    super(
      "too_many_appointments",
      409,
      "Você já tem muitos horários marcados. Para marcar outro, fale com o estabelecimento.",
    );
  }
}

/** Entre o resumo e o "sim", alguém mudou o preço: a pessoa confirmou outro valor. */
export class PriceChangedError extends AppError {
  constructor() {
    super("price_changed", 409, "O preço deste serviço mudou. Confira antes de marcar.");
  }
}

export class SameSlotError extends AppError {
  constructor() {
    super("same_slot", 422, "O agendamento já está neste horário.");
  }
}
