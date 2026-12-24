import { AppError } from "@/server/platform/errors";
import type { Opening } from "../openings";

/** Não há o que esperar: é só escolher um dos horários livres. */
export class SlotsAvailableError extends AppError {
  constructor(readonly alternatives: Opening[]) {
    super("slots_available", 409, "Já existe horário livre no período escolhido.");
  }

  override get details() {
    return { alternatives: this.alternatives };
  }
}

export class AlreadyWaitingError extends AppError {
  constructor() {
    super("already_waiting", 409, "Já existe uma espera por este serviço neste período.");
  }
}

export class TooManyWaitsError extends AppError {
  constructor() {
    super(
      "too_many_waits",
      409,
      "Você já está em muitas esperas. Saia de uma delas ou fale com o estabelecimento.",
    );
  }
}

export class CustomerUnreachableError extends AppError {
  constructor() {
    super(
      "customer_unreachable",
      422,
      "Não há como avisar quando abrir um horário: falta o telefone, ou a pessoa pediu para não receber mensagens. Para voltar a recebê-las, ela manda RECEBER pelo WhatsApp.",
    );
  }
}

export class WaitlistEntryClosedError extends AppError {
  constructor() {
    super("waitlist_entry_closed", 409, "Esta espera já foi encerrada.");
  }
}

export class OfferClosedError extends AppError {
  constructor() {
    super("offer_closed", 409, "Esta oferta já foi respondida ou passou do prazo.");
  }
}
