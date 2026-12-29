// A lista de espera, conferida por fora: a vaga servia a quem a recebeu, estava livre, era a vez
// dela, e nenhuma vaga ficou sem dono enquanto alguém esperava por ela.

import type { WaitlistOfferStatus, WaitlistStatus } from "@/generated/prisma/enums";
import type { Agenda } from "./agenda.ts";
import type { Admin } from "./database.ts";
import { datesFrom, localOf } from "./local.ts";
import type { Record as Log } from "./record.ts";
import { stamp } from "./record.ts";
import { overlaps, rangeOf, type Busy, type Rules } from "./rules.ts";
import type { Service, Shop } from "./shop.ts";
import { MINUTE, type Timeline } from "./timeline.ts";

/** Quem espera, e o quê. */
export interface Wait {
  id: string;
  customerId: string;
  service: Service;
  /** Nulo: qualquer profissional. */
  professionalId: string | null;
  from: number;
  until: number;
  status: WaitlistStatus;
  createdAt: number;
}

export interface Offer {
  id: string;
  waitId: string;
  professionalId: string;
  startsAt: number;
  endsAt: number;
  status: WaitlistOfferStatus;
  expiresAt: number;
  /** Se o aviso saiu. */
  wasSeen: boolean;
}

/** A folga para a pessoa responder antes do prazo de marcar. */
const TIME_TO_ANSWER = 5 * MINUTE;
const QUIET = { from: 22 * 60, until: 8 * 60 };

export const isOpen = ({ status }: Wait): boolean => status === "waiting" || status === "offered";

export const isBefore = (a: Wait, b: Wait): boolean =>
  a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id);

/** O que a pessoa recebeu e não quis, nas esperas que mantém, ou que não chegou a ver. */
export function turnedDown(wait: Wait, waits: readonly Wait[], offers: readonly Offer[]): Offer[] {
  const mine = new Set(
    waits.filter((each) => each.customerId === wait.customerId && isOpen(each)).map(({ id }) => id),
  );
  return offers.filter(
    ({ waitId, status }) => mine.has(waitId) && (status === "declined" || status === "expired"),
  );
}

interface Setup {
  admin: Admin;
  shop: Shop;
  rules: Rules;
  agenda: Agenda;
  timeline: Timeline;
  log: Log;
}

export class Waitlist {
  readonly #setup: Setup;
  readonly #checked = new Set<string>();

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  /** Confere as ofertas que acabaram de nascer. `isQuiet`: a agenda ainda é a que elas viram. */
  async check(isQuiet: boolean): Promise<void> {
    const { log } = this.#setup;
    const { waits, offers } = await this.#read();
    const born = offers.filter(({ id }) => !this.#checked.has(id));
    for (const offer of born) {
      this.#checked.add(offer.id);
      const wait = waits.find(({ id }) => id === offer.waitId);
      if (!wait) throw new Error("Uma oferta de uma espera que não existe.");
      log.count("vaga oferecida a quem esperava");
      this.#checkTerms(offer, wait);
      if (isQuiet && born.length === 1) this.#checkTurn(offer, wait, waits, offers);
      else log.count("sem conferir, porque a agenda mudou junto: de quem era a vez");
    }
  }

  /** De dia, com a fila em dia: ninguém espera pelo que está livre. */
  async audit(): Promise<void> {
    const { admin, shop, timeline, log } = this.#setup;
    const now = new Date(timeline.now);
    const onTheWay = await admin.outboxEvent.count({
      where: {
        tenantId: shop.id,
        type: { in: ["agenda.released", "waitlist.returned"] },
        status: { in: ["pending", "processing"] },
        availableAt: { lte: now },
      },
    });
    if (onTheWay > 0) return;
    const { waits, offers } = await this.#read();
    for (const offer of offers) {
      const isStale = offer.status === "pending" && offer.expiresAt < timeline.now - 2 * MINUTE;
      if (isStale) this.#complain("oferta vencida ainda no ar", stamp(offer.expiresAt));
    }
    for (const wait of waits.filter(isOpen)) {
      log.count("espera conferida");
      const isOffered = offers.some(
        ({ waitId, status }) => waitId === wait.id && status === "pending",
      );
      if (isOffered !== (wait.status === "offered")) {
        this.#complain("situação da espera não bate com a oferta", wait.status);
      }
      if (isOffered) continue;
      const slot = this.#findFor(wait, waits, offers);
      if (slot) this.#complain("vaga livre com alguém esperando por ela", slot);
    }
    await this.#checkOptedOut(waits.filter(isOpen));
  }

  #complain(rule: string, detail: string): void {
    const { log, timeline } = this.#setup;
    log.report({ at: timeline.now, level: "broken", rule, detail });
  }

  #describe({ professionalId, startsAt }: Offer, { service }: Wait): string {
    const host = this.#setup.shop.team.find(({ id }) => id === professionalId)?.name;
    return `${service.name} com ${host}, ${stamp(startsAt)}`;
  }

  /** O que a oferta diz: a hora de mandar, a duração, e se serve a quem a recebeu. */
  #checkTerms(offer: Offer, wait: Wait): void {
    const { service } = wait;
    const what = this.#describe(offer, wait);
    const { minute } = localOf(this.#setup.timeline.now);
    if (minute >= QUIET.from || minute < QUIET.until) {
      this.#complain("ofereceu vaga na hora de dormir", what);
    }
    if (offer.endsAt !== offer.startsAt + service.minutes * MINUTE) {
      this.#complain("ofereceu vaga com a duração errada", what);
    }
    const isWanted =
      wait.from <= offer.startsAt &&
      offer.endsAt <= wait.until &&
      (wait.professionalId ?? offer.professionalId) === offer.professionalId;
    if (!isWanted) this.#complain("ofereceu vaga que não serve à pessoa", what);
  }

  /** A vaga estava livre, ainda não tinha sido recusada, e era a vez desta pessoa. */
  #checkTurn(offer: Offer, wait: Wait, waits: readonly Wait[], offers: readonly Offer[]): void {
    const { service } = wait;
    const what = this.#describe(offer, wait);
    const others = offers.filter(({ id }) => id !== offer.id);
    if (!this.#isFree(offer, service, waits, others)) {
      this.#complain("ofereceu vaga que não está livre", what);
    }
    const past = turnedDown(wait, waits, others).filter(({ wasSeen }) => wasSeen);
    if (past.some((each) => isAlike(each, offer))) {
      this.#complain("ofereceu de novo o que a pessoa não quis", what);
    }
    const skipped = waits.find(
      (each) =>
        each.status === "waiting" &&
        isBefore(each, wait) &&
        this.#wouldTake(each, offer, waits, others),
    );
    if (skipped) this.#complain("a vaga foi para quem chegou depois", what);
  }

  /** Se esta outra pessoa também poderia ficar com o mesmo começo. */
  #wouldTake(wait: Wait, offer: Offer, waits: readonly Wait[], others: readonly Offer[]): boolean {
    const { service, professionalId, from, until } = wait;
    const { startsAt } = offer;
    const slot = { ...offer, endsAt: startsAt + service.minutes * MINUTE };
    return (
      from <= startsAt &&
      slot.endsAt <= until &&
      (professionalId ?? offer.professionalId) === offer.professionalId &&
      !turnedDown(wait, waits, others).some((each) => isAlike(each, slot)) &&
      this.#isFree(slot, service, waits, others)
    );
  }

  #isFree(
    { professionalId, startsAt }: Pick<Offer, "professionalId" | "startsAt">,
    service: Service,
    waits: readonly Wait[],
    others: readonly Offer[],
  ): boolean {
    const { rules, timeline } = this.#setup;
    const { date } = localOf(startsAt);
    const busy = this.#busy(waits, others);
    const search = { service, professionalId };
    return rules.openings(search, date, timeline.now + TIME_TO_ANSWER, busy).has(startsAt);
  }

  /** O que está tomado, contando o que já foi oferecido a alguém. */
  #busy(waits: readonly Wait[], offers: readonly Offer[]): Busy[] {
    const { agenda, timeline } = this.#setup;
    const pending = offers.flatMap(({ waitId, professionalId, startsAt, status, expiresAt }) => {
      const service = waits.find(({ id }) => id === waitId)?.service;
      const isPending = status === "pending" && expiresAt > timeline.now;
      return service && isPending ? [{ professionalId, ...rangeOf(startsAt, service) }] : [];
    });
    return [...agenda.busy(), ...pending];
  }

  /** O primeiro horário livre que serviria a quem está esperando, em palavras. */
  #findFor(wait: Wait, waits: readonly Wait[], offers: readonly Offer[]): string | null {
    const { rules, timeline } = this.#setup;
    const { service, professionalId, until } = wait;
    const from = Math.max(wait.from, timeline.now);
    const past = turnedDown(wait, waits, offers);
    const busy = this.#busy(waits, offers);
    for (const date of datesFrom(localOf(from).date, localOf(until).date)) {
      const openings = rules.openings(
        { service, professionalId },
        date,
        timeline.now + TIME_TO_ANSWER,
        busy,
      );
      for (const [startsAt, hosts] of openings) {
        const endsAt = startsAt + service.minutes * MINUTE;
        if (startsAt < from || endsAt > until) continue;
        const isNew = hosts.some(
          (host) => !past.some((each) => isAlike(each, { professionalId: host, startsAt, endsAt })),
        );
        if (isNew) return `${service.name}, ${stamp(startsAt)}`;
      }
    }
    return null;
  }

  /** Quem pediu para não receber mensagem não tem o que esperar. */
  async #checkOptedOut(waits: readonly Wait[]): Promise<void> {
    const muted = await this.#setup.admin.customer.count({
      where: { id: { in: waits.map(({ customerId }) => customerId) }, optedOutAt: { not: null } },
    });
    if (muted > 0) this.#complain("quem pediu para parar continua na lista de espera", `${muted}`);
  }

  async #read(): Promise<{ waits: Wait[]; offers: Offer[] }> {
    const { admin, shop } = this.#setup;
    const where = { tenantId: shop.id };
    const inOrder = [{ createdAt: "asc" as const }, { id: "asc" as const }];
    const [waits, offers] = await Promise.all([
      admin.waitlistEntry.findMany({ where, orderBy: inOrder }),
      admin.waitlistOffer.findMany({ where, orderBy: inOrder }),
    ]);
    return {
      waits: waits.map((row) => {
        const service = shop.services.find(({ id }) => id === row.serviceId);
        if (!service) throw new Error("Uma espera por um serviço que não existe.");
        const { id, customerId, professionalId, status } = row;
        return {
          id,
          customerId,
          professionalId,
          status,
          service,
          from: row.earliestAt.getTime(),
          until: row.latestAt.getTime(),
          createdAt: row.createdAt.getTime(),
        };
      }),
      offers: offers.map((row) => ({
        id: row.id,
        waitId: row.entryId,
        professionalId: row.professionalId,
        startsAt: row.startsAt.getTime(),
        endsAt: row.endsAt.getTime(),
        status: row.status,
        expiresAt: row.expiresAt.getTime(),
        wasSeen: row.notifiedAt !== null,
      })),
    };
  }
}

type Slot = Pick<Offer, "professionalId" | "startsAt" | "endsAt">;

/** Quem não quis as 10:00 também não quer as 10:15 com a mesma pessoa. */
const isAlike = (a: Slot, b: Slot): boolean =>
  a.professionalId === b.professionalId &&
  overlaps({ from: a.startsAt, to: a.endsAt }, { from: b.startsAt, to: b.endsAt });
