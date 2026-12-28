// O balcão: tudo o que se pede ao AgendaIA fora da conversa com o robô, pelo painel ou pela página
// pública. Cada pedido vem com a previsão da conta independente, e a resposta é conferida com ela.

import type { Actor } from "@/server/modules/audit/record-audit";
import type { AppointmentSummary } from "@/server/modules/scheduling/appointments";
import { bookAppointment, type Booking } from "@/server/modules/scheduling/book";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { AppError } from "@/server/platform/errors";
import type { Random } from "../../comum/sorteio.ts";
import type { Agenda, Booked } from "./agenda.ts";
import type { Author, Ledger } from "./ledger.ts";
import { idFrom } from "./plans.ts";
import type { Record as Log } from "./record.ts";
import { stamp } from "./record.ts";
import { overlaps, rangeOf, type Rules, type Who } from "./rules.ts";
import type { Professional, Service, Shop } from "./shop.ts";
import type { Timeline } from "./timeline.ts";

/** Deu certo, ou foi uma recusa prevista, com a explicação que a pessoa leria. */
export type Outcome<Result> = { done: Result } | { refused: AppError };

export interface Slot {
  service: Service;
  /** Nulo: quem estiver livre. */
  professional: Professional | null;
  at: number;
}

/** Lança se quem pede não pode mexer no horário deste cliente. */
export type Authorize = (row: { customerId: string }) => void;

interface Setup {
  shop: Shop;
  rules: Rules;
  agenda: Agenda;
  ledger: Ledger;
  timeline: Timeline;
  log: Log;
  random: Random;
  /** Avisa o worker de que pode haver o que fazer. */
  wake: () => void;
}

export class Desk {
  readonly #setup: Setup;

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  get now(): Date {
    return new Date(this.#setup.timeline.now);
  }

  /** Uma chave de idempotência, como a que o navegador cria a cada clique. */
  key = (scope: string) => ({ scope: `simulador.${scope}`, key: idFrom(this.#setup.random) });

  /** Faz o pedido, confere a agenda logo depois e separa recusa de defeito. */
  async attempt<Result>(author: Author, work: () => Promise<Result>): Promise<Outcome<Result>> {
    const { ledger, wake, log } = this.#setup;
    try {
      const done = await work();
      await ledger.check(author);
      wake();
      return { done };
    } catch (error) {
      if (!(error instanceof AppError) || error.httpStatus >= 500) throw error;
      log.count(`recusa ${error.code}`);
      return { refused: error };
    }
  }

  async book(
    slot: Slot,
    { actor, source, customer }: Pick<Booking, "actor" | "source" | "customer">,
  ): Promise<Outcome<AppointmentSummary>> {
    const { service, professional, at } = slot;
    const who = whoIs(actor);
    const isFree = this.#isFree(slot, who);
    const outcome = await this.attempt(authorOf(who), () =>
      bookAppointment(
        {
          tenantId: this.#setup.shop.id,
          actor,
          source,
          customer,
          serviceId: service.id,
          professionalId: professional?.id ?? null,
          startsAt: new Date(at),
          expectedPriceCents: service.cents,
        },
        this.key("marcar"),
        this.now,
      ),
    );
    this.#compare(outcome, isFree, slot);
    return outcome;
  }

  async reschedule(
    row: Booked,
    slot: Slot,
    actor: Actor,
    authorize: Authorize = () => {},
  ): Promise<Outcome<AppointmentSummary>> {
    const who = whoIs(actor);
    const isFree = this.#isFree(slot, who, row.id);
    const outcome = await this.attempt(authorOf(who), () =>
      rescheduleAppointment(
        {
          tenantId: this.#setup.shop.id,
          appointmentId: row.id,
          actor,
          authorize,
          source: who === "staff" ? "panel" : "public_page",
          startsAt: new Date(slot.at),
          professionalId: slot.professional?.id ?? null,
        },
        this.key("remarcar"),
        this.now,
      ),
    );
    this.#compare(outcome, isFree, slot);
    return outcome;
  }

  cancel(
    row: Booked,
    actor: Actor,
    authorize: Authorize = () => {},
  ): Promise<Outcome<AppointmentSummary>> {
    const { shop } = this.#setup;
    const change = { tenantId: shop.id, appointmentId: row.id, actor, authorize };
    const author = authorOf(whoIs(actor));
    return this.attempt(author, () => cancelAppointment(change, this.now));
  }

  /** Se alguém que sirva está livre, pela conta independente. */
  #isFree({ service, professional, at }: Slot, who: Who, except?: string): boolean {
    const { rules, agenda, shop, timeline } = this.#setup;
    const range = rangeOf(at, service);
    const busy = agenda.busy(except);
    return shop.team
      .filter(({ id }) => professional === null || professional.id === id)
      .some(({ id }) => {
        const problems = rules.problems({ professionalId: id, service, at }, who, timeline.now);
        const isTaken = busy.some((each) => each.professionalId === id && overlaps(each, range));
        return problems.length === 0 && !isTaken;
      });
  }

  /** Marcar o que não podia, o livro-caixa acusa. Aqui se acusa o contrário. */
  #compare(outcome: Outcome<unknown>, isFree: boolean, { service, professional, at }: Slot): void {
    const isDenied = "refused" in outcome && outcome.refused.code === "slot_unavailable";
    if (!isDenied || !isFree) return;
    const { log, timeline } = this.#setup;
    log.report({
      at: timeline.now,
      level: "broken",
      rule: "recusou um horário livre",
      detail: `${service.name} com ${professional?.name ?? "qualquer um"}, ${stamp(at)}`,
    });
  }
}

const whoIs = ({ type }: Actor): Who => (type === "user" ? "staff" : "customer");
const authorOf = (who: Who): Author => (who === "staff" ? "staff" : "page");
