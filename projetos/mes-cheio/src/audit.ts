// O que se confere com calma: de madrugada, se cada pessoa sabe o que tem marcado; no fim do mês,
// se nada ficou pelo caminho e se cada lembrete saiu uma vez, na hora certa.

import type { Agenda, Booked } from "./agenda.ts";
import { compare, isSame } from "./beliefs.ts";
import type { Admin } from "./database.ts";
import { localOf } from "./local.ts";
import type { Network, Sent } from "./network.ts";
import type { People } from "./people.ts";
import type { Person } from "./person.ts";
import type { Visit } from "./reading.ts";
import { stamp, type Record as Log } from "./record.ts";
import type { Shop } from "./shop.ts";
import { HOUR, MINUTE, type Timeline } from "./timeline.ts";

interface Setup {
  admin: Admin;
  shop: Shop;
  agenda: Agenda;
  people: People;
  network: Network;
  timeline: Timeline;
  log: Log;
}

const REMINDERS = [24 * HOUR, 2 * HOUR] as const;
/** Quanto um lembrete pode atrasar sem ninguém estranhar: uma nova tentativa leva até um minuto. */
const SLACK = 5 * MINUTE;

const tell = ({ service, professional, at }: Visit): string =>
  `${service} com ${professional}, ${stamp(at)}`;

export class Audit {
  readonly #setup: Setup;

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  #complain(rule: string, detail: string, who?: string): void {
    const { log, timeline } = this.#setup;
    log.report({ at: timeline.now, level: "broken", rule, detail, who });
  }

  /** O que cada pessoa acha que tem marcado é o que está na agenda. */
  async beliefs(): Promise<void> {
    const { people, agenda, network, timeline, log } = this.#setup;
    for (const person of people.all) {
      if (person.mind.withTeam || !person.isSettled) {
        log.count("conferência adiada: conversa em andamento");
        continue;
      }
      if (network.missedSince(person) !== null) {
        log.count("conferência adiada: uma resposta não chegou à pessoa");
        continue;
      }
      const customers = await people.customersOf(person);
      const actual = agenda.upcomingOf(customers, timeline.now).map((row) => agenda.visitOf(row));
      const believed = person.mind.visits.filter(({ at }) => at > timeline.now);
      const { ghosts, surprises } = compare(believed, actual);
      log.count("pessoa conferida");
      log.count("horário conferido", actual.length);
      const hadToGuess = person.mind.isGuessing;
      person.mind.isGuessing = false;
      if (ghosts.length + surprises.length === 0) continue;
      // Uma queixa por erro: dali em diante, ela já sabe.
      person.mind.visits = [...actual].sort((a, b) => a.at - b.at);
      if (hadToGuess) {
        const rule = "o aviso não disse qual horário mudou, e a pessoa entendeu o errado";
        const detail = surprises.map(tell).join("; ");
        log.report({ at: timeline.now, level: "odd", rule, detail, who: person.name });
        continue;
      }
      for (const visit of ghosts) {
        this.#complain("a pessoa acha que tem um horário que não existe", tell(visit), person.name);
      }
      for (const visit of surprises) {
        this.#complain("há um horário que a pessoa não sabe que tem", tell(visit), person.name);
      }
    }
  }

  /** Nada esquecido na fila nem sem resposta. */
  async leftovers(): Promise<void> {
    const { admin, shop, timeline, log } = this.#setup;
    const now = new Date(timeline.now);
    const stuck = await admin.outboxEvent.findMany({
      where: {
        tenantId: shop.id,
        OR: [
          { status: "dead" },
          {
            status: { in: ["pending", "processing"] },
            availableAt: { lt: new Date(timeline.now - 10 * MINUTE) },
          },
        ],
      },
      select: { type: true, status: true, lastError: true, attempts: true },
    });
    for (const { type, status, lastError, attempts } of stuck) {
      if (lastError?.includes("meta_131026"))
        log.count("envio desistido: a pessoa não tem WhatsApp");
      else if (lastError?.includes("meta_131000"))
        log.count("envio desistido: a Meta não entregou");
      else
        this.#complain(
          "evento parado na fila",
          `${type} (${status}, ${attempts} tentativas): ${lastError}`,
        );
    }
    const unheard = await admin.message.count({
      where: {
        tenantId: shop.id,
        direction: "inbound",
        handledAt: null,
        createdAt: { lt: new Date(now.getTime() - 10 * MINUTE) },
        conversation: { status: "automated" },
      },
    });
    if (unheard > 0) this.#complain("mensagem de cliente que o robô nunca leu", `${unheard}`);
  }

  /** Cada lembrete uma vez, na hora, e nenhum para quem não devia receber. */
  async reminders(): Promise<void> {
    const { agenda, network, people, timeline, log } = this.#setup;
    const sent = network.sent.filter(({ content }) => content.kind === "appointment_reminder");
    const mine = new Map<string, Sent[]>();
    for (const each of sent) {
      if (each.content.kind !== "appointment_reminder") continue;
      const { serviceName, professionalName, startsAt } = each.content;
      const visit = {
        service: serviceName,
        professional: professionalName,
        at: startsAt.getTime(),
      };
      const key = `${each.to.digits} ${tell(visit)}`;
      mine.set(key, [...(mine.get(key) ?? []), each]);
    }
    for (const row of agenda.rows.values()) {
      const person = await people.ofCustomer(row.customerId);
      if (!person?.hasWhatsapp) continue;
      const visit = agenda.visitOf(row);
      const key = `${person.digits} ${tell(visit)}`;
      const got = mine.get(key) ?? [];
      for (const before of REMINDERS) {
        const dueAt = row.startsAt - before;
        if (dueAt > timeline.now) continue;
        this.#checkReminder(row, person, visit, dueAt, got);
      }
      log.count("lembretes conferidos");
    }
  }

  #checkReminder(
    row: Booked,
    person: Person,
    visit: Visit,
    dueAt: number,
    got: readonly Sent[],
  ): void {
    const { log, agenda } = this.#setup;
    const isAliveAt = (each: Booked): boolean =>
      each.createdAt < dueAt && (each.closedAt === null || each.closedAt > dueAt);
    const isAlive = isAliveAt(row);
    // Desistiu e marcou de novo no mesmo lugar: o lembrete é do outro, e o texto é igual.
    const isReplaced = [...agenda.rows.values()].some(
      (each) => each !== row && isSame(agenda.visitOf(each), visit) && isAliveAt(each),
    );
    const near = got.filter(({ sentAt }) => dueAt <= sentAt && sentAt <= dueAt + SLACK);
    const isMuted = person.mutedAt(dueAt);
    if (isAlive && !isMuted && near.length === 0) {
      this.#complain("lembrete que não saiu", `${tell(visit)}, às ${stamp(dueAt)}`, person.name);
    }
    if (near.some(({ hasBounced }) => hasBounced)) log.count("lembrete que a Meta não entregou");
    if (near.length > 1) {
      if (near.every(({ key }) => key === near[0]?.key))
        log.count("lembrete repetido por falha da rede");
      else this.#complain("lembrete repetido", tell(visit), person.name);
    }
    const wasClosedBefore = row.closedAt !== null && row.closedAt < dueAt - MINUTE;
    if (wasClosedBefore && !isReplaced && near.length > 0) {
      this.#complain("lembrete de um horário que não valia mais", tell(visit), person.name);
    }
    if (isAlive && isMuted && near.length > 0) {
      this.#complain("lembrete a quem pediu para não receber", tell(visit), person.name);
    }
  }

  /** O que saiu duas vezes, e o que saiu na hora de dormir. */
  deliveries(): void {
    const { network, log } = this.#setup;
    const byKey = new Map<string, Sent[]>();
    for (const each of network.sent) byKey.set(each.key, [...(byKey.get(each.key) ?? []), each]);
    for (const copies of byKey.values()) {
      if (copies.length === 1) continue;
      log.count("mensagem repetida", copies.length - 1);
      const [first] = copies;
      if (first && !first.wasInterrupted && !first.hasBounced) {
        this.#complain(
          "mensagem enviada duas vezes sem motivo",
          first.text.slice(0, 80),
          first.to.name,
        );
      }
    }
    for (const { content, sentAt, to } of network.sent) {
      if (content.kind !== "waitlist_offer") continue;
      const { minute } = localOf(sentAt);
      if (minute >= 8 * 60 && minute < 22 * 60) continue;
      this.#complain("oferta de vaga na hora de dormir", stamp(sentAt), to.name);
    }
  }
}
