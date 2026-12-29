// O balcão: tudo o que se pede ao AgendaIA fora da conversa com o robô, pelo painel ou pela página
// pública. Cada pedido vem com a previsão da conta independente, e a resposta é conferida com ela.

import type { Actor } from "@/server/modules/audit/record-audit";
import type { AppointmentSummary } from "@/server/modules/scheduling/appointments";
import { bookAppointment, type Booking } from "@/server/modules/scheduling/book";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { AppError } from "@/server/platform/errors";
import { runInRequestContext } from "@/server/platform/request-context";
import type { Random } from "../../comum/sorteio.ts";
import type { Agenda, Booked } from "./agenda.ts";
import { FROM_PAGE, type Author } from "./ledger.ts";
import { idFrom } from "./plans.ts";
import type { Record as Log } from "./record.ts";
import { stamp } from "./record.ts";
import { overlaps, rangeOf, type Busy, type Rules, type Who } from "./rules.ts";
import type { Professional, Service, Shop } from "./shop.ts";
import { chance } from "./streams.ts";
import type { Timeline } from "./timeline.ts";
import type { Verdicts } from "./verdicts.ts";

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
  timeline: Timeline;
  log: Log;
  random: Random;
  verdicts: Verdicts;
  /** A chance de um pedido sair duas vezes no mesmo instante. */
  doubled: number;
  /** Confere o que o pedido mudou na agenda. */
  check: (author: Author) => Promise<void>;
  /** Avisa o worker de que pode haver o que fazer. */
  wake: () => void;
}

/** Um horário, pedido por quem e com o que em volta. */
interface Situation {
  slot: Slot;
  who: Who;
  /** O agendamento que sai do lugar, se for uma troca. */
  except?: string;
}

const idOf = ({ id }: AppointmentSummary): string => id;

export class Desk {
  readonly #setup: Setup;
  #requests = 0;

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  get now(): Date {
    return new Date(this.#setup.timeline.now);
  }

  /** Uma chave de idempotência, como a que o navegador cria a cada clique. */
  key = (scope: string) => ({ scope: `simulador.${scope}`, key: idFrom(this.#setup.random) });

  /**
   * Faz o pedido, confere a agenda logo depois e separa recusa de defeito. Com `idOf`, que diz o
   * que ele criou, o pedido pode sair em dobro.
   */
  async attempt<Result>(
    author: Author,
    work: () => Promise<Result>,
    idOf?: (result: Result) => string,
  ): Promise<Outcome<Result>> {
    const { check, wake, log } = this.#setup;
    // Como as rotas fazem: é por aqui que a auditoria separa um pedido do outro.
    const correlationId = `${author === "page" ? FROM_PAGE : "painel-"}${(this.#requests += 1)}`;
    try {
      const done = await runInRequestContext({ correlationId }, () =>
        idOf ? this.#submit(work, idOf) : work(),
      );
      await check(author);
      wake();
      return { done };
    } catch (error) {
      if (!(error instanceof AppError) || error.httpStatus >= 500) throw error;
      log.count(`recusa ${error.code}`);
      return { refused: error };
    }
  }

  /** O clique duplo: o mesmo pedido, com a mesma chave, ao mesmo tempo. Vale por um. */
  async #submit<Result>(
    work: () => Promise<Result>,
    idOf: (result: Result) => string,
  ): Promise<Result> {
    const { random, doubled, log, timeline } = this.#setup;
    if (!chance(random, doubled)) return work();
    log.count("pedido em dobro");
    const both = await Promise.allSettled([work(), work()]);
    const [first, second] = both.flatMap((each) =>
      each.status === "fulfilled" ? [each.value] : [],
    );
    // Os dois recusados: repete, para a recusa chegar a quem pediu.
    if (first === undefined) return work();
    if (second !== undefined && idOf(first) !== idOf(second)) {
      const rule = "o clique duplo valeu por dois pedidos";
      log.report({ at: timeline.now, level: "broken", rule, detail: "" });
    }
    return first;
  }

  async book(
    slot: Slot,
    { actor, source, customer }: Pick<Booking, "actor" | "source" | "customer">,
  ): Promise<Outcome<AppointmentSummary>> {
    const { service, professional, at } = slot;
    const situation = { slot, who: whoIs(actor) };
    const wasFree = this.#isFree(situation);
    const [key, now] = [this.key("marcar"), this.now];
    const outcome = await this.attempt(
      authorOf(situation.who),
      () =>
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
          key,
          now,
        ),
      idOf,
    );
    if (wasFree) await this.#doubt(outcome, situation);
    return outcome;
  }

  async reschedule(
    row: Booked,
    slot: Slot,
    actor: Actor,
    authorize: Authorize = () => {},
  ): Promise<Outcome<AppointmentSummary>> {
    const who = whoIs(actor);
    const situation = { slot, who, except: row.id };
    const wasFree = this.#isFree(situation);
    const [key, now] = [this.key("remarcar"), this.now];
    const outcome = await this.attempt(
      authorOf(who),
      () =>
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
          key,
          now,
        ),
      idOf,
    );
    if (wasFree) await this.#doubt(outcome, situation);
    return outcome;
  }

  cancel(
    row: Booked,
    actor: Actor,
    authorize: Authorize = () => {},
  ): Promise<Outcome<AppointmentSummary>> {
    const { shop } = this.#setup;
    const change = { tenantId: shop.id, appointmentId: row.id, actor, authorize };
    const now = this.now;
    return this.attempt(authorOf(whoIs(actor)), () => cancelAppointment(change, now), idOf);
  }

  /** Se alguém que sirva está livre, pela conta independente. */
  #isFree(
    { slot: { service, professional, at }, who, except }: Situation,
    busy: readonly Busy[] = this.#setup.agenda.busy(except),
    rulesAt = this.#setup.timeline.now,
  ): boolean {
    const { rules, shop, timeline } = this.#setup;
    const range = rangeOf(at, service);
    return shop.team
      .filter(({ id }) => professional === null || professional.id === id)
      .some(({ id }) => {
        const asked = { professionalId: id, service, at };
        const isTaken = busy.some((each) => each.professionalId === id && overlaps(each, range));
        return !isTaken && rules.problems(asked, who, timeline.now, rulesAt).length === 0;
      });
  }

  /** Marcar o que não podia, o livro-caixa acusa. Aqui se acusa o contrário. */
  async #doubt(outcome: Outcome<unknown>, situation: Situation): Promise<void> {
    if (!("refused" in outcome) || outcome.refused.code !== "slot_unavailable") return;
    const { log, timeline, verdicts, agenda } = this.#setup;
    const { slot, except } = situation;
    await verdicts.soon(({ end }) => {
      // Livre quando pediu, e ainda livre depois, sem ninguém ter passado por ali.
      const busy = agenda.busy(except, timeline.now);
      if (!this.#isFree(situation, busy) || !this.#isFree(situation, busy, end)) {
        log.count("recusa: alguém chegou antes, no mesmo instante");
        return;
      }
      log.report({
        at: timeline.now,
        level: "broken",
        rule: "recusou um horário livre",
        detail: `${slot.service.name} com ${slot.professional?.name ?? "qualquer um"}, ${stamp(slot.at)}`,
      });
    });
  }
}

const whoIs = ({ type }: Actor): Who => (type === "user" ? "staff" : "customer");
const authorOf = (who: Who): Author => (who === "staff" ? "staff" : "page");
