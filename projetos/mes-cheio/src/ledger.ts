// Confere cada mudança na agenda: o horário podia mesmo ser marcado, ninguém ficou por cima de
// ninguém, quem mudou pelo WhatsApp disse "sim" àquilo, e a auditoria diz quem foi.

import { z } from "zod";
import { isOccupying, type Agenda, type Booked, type Changed } from "./agenda.ts";
import { isSame } from "./beliefs.ts";
import type { Admin } from "./database.ts";
import type { People } from "./people.ts";
import type { Person, Yes } from "./person.ts";
import { stamp, type Finding, type Record as Log } from "./record.ts";
import { overlaps, rangeOf, type Rules } from "./rules.ts";
import { MINUTE, type Timeline } from "./timeline.ts";

/** De onde veio a mudança: da conversa com o robô, da página pública, da equipe ou de ninguém. */
export type Author = "chat" | "page" | "staff" | "system";

/** O que a página pública pede leva este começo na identificação do pedido. */
export const FROM_PAGE = "pagina-";

/** Um registro da auditoria: quem deixou o horário nesta situação. */
interface Act {
  author: Author;
  isBirth: boolean;
  status: string;
}

interface Setup {
  admin: Admin;
  agenda: Agenda;
  rules: Rules;
  people: People;
  log: Log;
  timeline: Timeline;
}

type Complain = (rule: string, detail?: string, level?: Finding["level"]) => void;

/** Por quanto tempo um "sim" dado a outra pergunta ainda pode ser lido como sendo a esta. */
const CROSSING = 2 * MINUTE;

const statusSchema = z.object({ status: z.string() });

export class Ledger {
  /** Chamado a cada horário marcado. */
  onBooked: (row: Booked) => void = () => {};
  readonly #setup: Setup;

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  /**
   * Lê o que mudou e confere. `expected`: quem mexeu, se só um pode ter sido. Devolve quantas
   * mudanças achou.
   */
  async check(expected: Author | null = null): Promise<number> {
    const changes = await this.#setup.agenda.refresh();
    if (changes.length === 0) return 0;
    const acts = await this.#actsOn(changes.map(({ after }) => after.id));
    for (const change of changes) {
      await this.#checkOne(change, acts.get(change.after.id) ?? [], expected);
      if (!change.before) this.onBooked(change.after);
    }
    return changes.length;
  }

  /** O que a auditoria conta destes horários, do primeiro registro ao último. */
  async #actsOn(ids: readonly string[]): Promise<Map<string, Act[]>> {
    const rows = await this.#setup.admin.auditLog.findMany({
      where: { entityType: "appointment", entityId: { in: [...ids] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        entityId: true,
        action: true,
        actorType: true,
        correlationId: true,
        after: true,
      },
    });
    const acts = new Map<string, Act[]>();
    for (const { entityId, action, actorType, correlationId, after } of rows) {
      const isFromPage = correlationId?.startsWith(FROM_PAGE) ?? false;
      const author =
        actorType === "user"
          ? "staff"
          : actorType !== "customer"
            ? "system"
            : isFromPage
              ? "page"
              : "chat";
      const act = {
        author,
        isBirth: action === "booked",
        status: statusSchema.parse(after).status,
      } as const;
      acts.set(entityId, [...(acts.get(entityId) ?? []), act]);
    }
    return acts;
  }

  async #checkOne(
    { before, after }: Changed,
    acts: readonly Act[],
    expected: Author | null,
  ): Promise<void> {
    const { people, agenda, log, timeline } = this.#setup;
    const person = await people.ofCustomer(after.customerId);
    const visit = agenda.visitOf(after);
    const complain: Complain = (rule, detail = "", level = "broken") =>
      log.report({
        at: timeline.now,
        level,
        rule,
        detail: `${visit.service} com ${visit.professional}, ${stamp(visit.at)}${detail && `: ${detail}`}`,
        who: person?.name,
      });
    /** Quem fez, segundo a auditoria. Precisa bater com quem o simulador viu fazer. */
    const authorOf = (act: Act | undefined): Author | null => {
      if (!act) complain("mudou a agenda sem deixar registro na auditoria");
      else if (expected && act.author !== expected) {
        complain("a auditoria diz que foi outro", `${act.author}, e foi ${expected}`);
      }
      return act?.author ?? null;
    };

    const birth = acts.find(({ isBirth }) => isBirth);
    if (!before) {
      log.count(`marcado por ${after.source}`);
      this.#checkBirth(after, authorOf(birth), person, complain);
    }
    // Pode ter mudado só de cadastro: duas fichas da mesma pessoa viram uma.
    const was = before?.status ?? birth?.status ?? after.status;
    if (was === after.status) return;
    log.count(`passou a ${after.status}`);
    const author = authorOf(acts.findLast(({ status }) => status === after.status));
    if (author === "chat") this.#checkChange(was, after, person, complain);
  }

  /** O horário acabou de nascer. */
  #checkBirth(row: Booked, author: Author | null, person: Person | null, complain: Complain): void {
    const { agenda } = this.#setup;
    for (const problem of this.#problemsOf(row, author)) complain(`marcou ${problem}`);
    if (row.source !== "whatsapp") return;
    const visit = agenda.visitOf(row);
    const replaced = row.replaces ? agenda.rows.get(row.replaces) : undefined;
    const from = replaced && agenda.visitOf(replaced);
    const wasAccepted = spendYes(person, ({ accepted }) => {
      if (accepted.kind === "reschedule") {
        const to = { ...accepted.to, service: accepted.from.service };
        return from !== undefined && isSame(accepted.from, from) && isSame(to, visit);
      }
      const isBooking = accepted.kind === "book" || accepted.kind === "offer";
      return isBooking && !from && isSame(accepted.visit, visit) && accepted.cents === row.cents;
    });
    if (!wasAccepted) this.#blame("marcou", person, complain);
  }

  /** Não houve "sim" a isto. O robô inventou, ou leu nesta pergunta o "sim" que era da anterior? */
  #blame(what: string, person: Person | null, complain: Complain): void {
    const { now } = this.#setup.timeline;
    const isCrossed = spendYes(person, ({ isBlind, at }) => isBlind && at > now - CROSSING);
    if (!isCrossed) return complain(`${what} sem o sim da pessoa`);
    complain("o sim era à pergunta anterior, e o robô entendeu que era à última", what, "odd");
  }

  /** O que mudou pela conversa precisa do "sim" de quem é o horário. */
  #checkChange(was: string, row: Booked, person: Person | null, complain: Complain): void {
    const visit = this.#setup.agenda.visitOf(row);
    const said = (kind: "cancel" | "attendance"): boolean =>
      spendYes(person, ({ accepted }) => accepted.kind === kind && isSame(accepted.visit, visit));
    if (row.status === "cancelled" && !said("cancel")) this.#blame("cancelou", person, complain);
    const isConfirming = was === "pending_confirmation" && row.status === "confirmed";
    if (isConfirming && !said("attendance")) this.#blame("confirmou presença", person, complain);
  }

  /** O que haveria de errado em um horário recém-marcado. */
  #problemsOf(row: Booked, author: Author | null): string[] {
    const { rules, agenda, timeline } = this.#setup;
    const service = rules.shop.services.find(({ id }) => id === row.serviceId);
    if (!service) return ["um serviço que não existe"];
    const { id, professionalId, startsAt: at, createdAt } = row;
    const who = author === "staff" ? "staff" : "customer";
    // Se a regra mudou no mesmo instante, vale a de antes ou a de depois.
    const problems = [createdAt, timeline.now]
      .map((rulesAt) =>
        rules.problems({ id, professionalId, service, at }, who, createdAt, rulesAt),
      )
      .reduce((best, each) => (each.length < best.length ? each : best));
    const range = rangeOf(at, service);
    if (range.from !== row.blockedFrom || range.to !== row.blockedUntil) {
      problems.push("com o tempo de preparo errado");
    }
    if (row.endsAt !== at + service.minutes * MINUTE) problems.push("com a duração errada");
    if (!row.replaces && row.cents !== service.cents) problems.push("com o preço errado");
    const isTaken =
      isOccupying(row) &&
      agenda
        .busy(row.id)
        .some((busy) => busy.professionalId === professionalId && overlaps(busy, range));
    if (isTaken) problems.push("por cima de outro cliente");
    return problems;
  }
}

/** Gasta o "sim" que autoriza a mudança: cada um vale uma vez. */
function spendYes(person: Person | null, matches: (yes: Yes) => boolean): boolean {
  if (!person) return false;
  const index = person.yeses.findLastIndex(matches);
  if (index < 0) return false;
  person.yeses.splice(index, 1);
  return true;
}
