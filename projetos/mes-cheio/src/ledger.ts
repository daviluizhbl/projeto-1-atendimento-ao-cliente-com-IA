// Confere cada mudança na agenda no instante em que ela acontece: o horário podia mesmo ser marcado,
// ninguém ficou por cima de ninguém, e quem mudou pelo WhatsApp disse "sim" àquilo.

import type { Agenda, Booked, Changed } from "./agenda.ts";
import { isSame } from "./beliefs.ts";
import type { Accepted } from "./brain.ts";
import type { People } from "./people.ts";
import type { Person } from "./person.ts";
import type { Record as Log } from "./record.ts";
import { stamp } from "./record.ts";
import { overlaps, rangeOf, type Rules } from "./rules.ts";
import { MINUTE, type Timeline } from "./timeline.ts";

/** De onde veio a mudança: da conversa com o robô, da página pública, da equipe ou de ninguém. */
export type Author = "chat" | "page" | "staff" | "system";

export class Ledger {
  /** Chamado a cada horário marcado. */
  onBooked: (row: Booked) => void = () => {};
  readonly #agenda: Agenda;
  readonly #rules: Rules;
  readonly #people: People;
  readonly #log: Log;
  readonly #timeline: Timeline;

  constructor(setup: {
    agenda: Agenda;
    rules: Rules;
    people: People;
    log: Log;
    timeline: Timeline;
  }) {
    this.#agenda = setup.agenda;
    this.#rules = setup.rules;
    this.#people = setup.people;
    this.#log = setup.log;
    this.#timeline = setup.timeline;
  }

  /** Lê o que mudou e confere. */
  async check(author: Author): Promise<void> {
    for (const change of await this.#agenda.refresh()) {
      await this.#checkOne(change, author);
      if (!change.before) this.onBooked(change.after);
    }
  }

  async #checkOne({ before, after }: Changed, author: Author): Promise<void> {
    const person = await this.#people.ofCustomer(after.customerId);
    const visit = this.#agenda.visitOf(after);
    const complain = (rule: string, detail = ""): void =>
      this.#log.report({
        at: this.#timeline.now,
        level: "broken",
        rule,
        detail: `${visit.service} com ${visit.professional}, ${stamp(visit.at)}${detail && `: ${detail}`}`,
        who: person?.name,
      });

    if (!before) {
      this.#log.count(`marcado por ${after.source}`);
      for (const problem of this.#problemsOf(after, author)) complain(`marcou ${problem}`);
      if (after.source !== "whatsapp") return;
      const replaced = after.replaces ? this.#agenda.rows.get(after.replaces) : undefined;
      const from = replaced && this.#agenda.visitOf(replaced);
      const wasAccepted =
        person &&
        spendYes(person, (accepted) => {
          if (accepted.kind === "reschedule") {
            const to = { ...accepted.to, service: accepted.from.service };
            return from !== undefined && isSame(accepted.from, from) && isSame(to, visit);
          }
          const isBooking = accepted.kind === "book" || accepted.kind === "offer";
          return (
            isBooking && !from && isSame(accepted.visit, visit) && accepted.cents === after.cents
          );
        });
      if (!wasAccepted) complain("marcou sem o sim da pessoa");
      return;
    }

    // Pode ter mudado só de cadastro: duas fichas da mesma pessoa viram uma.
    if (before.status === after.status) return;
    this.#log.count(`passou a ${after.status}`);
    if (author !== "chat") return;
    if (after.status === "cancelled") {
      const wasAccepted =
        person &&
        spendYes(person, (accepted) => accepted.kind === "cancel" && isSame(accepted.visit, visit));
      if (!wasAccepted) complain("cancelou sem o sim da pessoa");
    }
    if (before.status === "pending_confirmation" && after.status === "confirmed") {
      const wasAccepted =
        person &&
        spendYes(
          person,
          (accepted) => accepted.kind === "attendance" && isSame(accepted.visit, visit),
        );
      if (!wasAccepted) complain("confirmou presença sem o sim da pessoa");
    }
  }

  /** O que haveria de errado em um horário recém-marcado. */
  #problemsOf(row: Booked, author: Author): string[] {
    const service = this.#rules.shop.services.find(({ id }) => id === row.serviceId);
    if (!service) return ["um serviço que não existe"];
    const { professionalId, startsAt: at } = row;
    const who = author === "staff" ? "staff" : "customer";
    const problems = this.#rules.problems({ professionalId, service, at }, who, this.#timeline.now);
    const range = rangeOf(at, service);
    if (range.from !== row.blockedFrom || range.to !== row.blockedUntil) {
      problems.push("com o tempo de preparo errado");
    }
    if (row.endsAt !== at + service.minutes * MINUTE) problems.push("com a duração errada");
    if (!row.replaces && row.cents !== service.cents) problems.push("com o preço errado");
    const isTaken = this.#agenda
      .busy(row.id)
      .some((busy) => busy.professionalId === professionalId && overlaps(busy, range));
    if (isTaken) problems.push("por cima de outro cliente");
    return problems;
  }
}

/** Gasta o "sim" que autoriza a mudança: cada um vale uma vez. */
function spendYes({ yeses }: Person, matches: (accepted: Accepted) => boolean): boolean {
  const index = yeses.findLastIndex(({ accepted }) => matches(accepted));
  if (index < 0) return false;
  yeses.splice(index, 1);
  return true;
}
