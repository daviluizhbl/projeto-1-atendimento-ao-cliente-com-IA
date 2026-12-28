// A agenda como está no banco, lida por fora do AgendaIA, e o que mudou nela a cada passo.

import type { AppointmentSource, AppointmentStatus } from "@/generated/prisma/enums";
import type { Admin } from "./database.ts";
import type { Visit } from "./reading.ts";
import type { Busy } from "./rules.ts";
import type { Shop } from "./shop.ts";
import type { Timeline } from "./timeline.ts";

export interface Booked {
  id: string;
  customerId: string;
  professionalId: string;
  serviceId: string;
  status: AppointmentStatus;
  source: AppointmentSource;
  startsAt: number;
  endsAt: number;
  blockedFrom: number;
  blockedUntil: number;
  cents: number;
  /** O que foi trocado por este. */
  replaces: string | null;
  createdAt: number;
  /** Quando deixou de valer: cancelado, remarcado ou já atendido. */
  closedAt: number | null;
}

/** `before` nulo: acabou de nascer. */
export interface Changed {
  before: Booked | null;
  after: Booked;
}

const OCCUPYING: ReadonlySet<AppointmentStatus> = new Set([
  "pending_confirmation",
  "confirmed",
  "completed",
]);
const ACTIVE: ReadonlySet<AppointmentStatus> = new Set(["pending_confirmation", "confirmed"]);
export const isActive = ({ status }: Booked): boolean => ACTIVE.has(status);

export class Agenda {
  readonly rows = new Map<string, Booked>();
  readonly #admin: Admin;
  readonly #shop: Shop;
  readonly #timeline: Timeline;
  #since = 0;

  constructor(admin: Admin, shop: Shop, timeline: Timeline) {
    this.#admin = admin;
    this.#shop = shop;
    this.#timeline = timeline;
  }

  /** Lê o que foi gravado desde a última vez. */
  async refresh(): Promise<Changed[]> {
    const rows = await this.#admin.appointment.findMany({
      where: { tenantId: this.#shop.id, updatedAt: { gte: new Date(this.#since) } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    this.#since = this.#timeline.now;
    return rows.flatMap((row) => {
      const after: Booked = {
        id: row.id,
        customerId: row.customerId,
        professionalId: row.professionalId,
        serviceId: row.serviceId,
        status: row.status,
        source: row.source,
        startsAt: row.startsAt.getTime(),
        endsAt: row.endsAt.getTime(),
        blockedFrom: row.blockedFrom.getTime(),
        blockedUntil: row.blockedUntil.getTime(),
        cents: row.priceCents,
        replaces: row.rescheduledFromId,
        createdAt: row.createdAt.getTime(),
        closedAt: null,
      };
      const before = this.rows.get(row.id) ?? null;
      if (!isActive(after)) after.closedAt = before?.closedAt ?? this.#timeline.now;
      this.rows.set(row.id, after);
      const isSame = before !== null && JSON.stringify(before) === JSON.stringify(after);
      return isSame ? [] : [{ before, after }];
    });
  }

  /** O que ocupa a agenda, fora o agendamento `except`. */
  busy(except?: string): Busy[] {
    return [...this.rows.values()]
      .filter((row) => OCCUPYING.has(row.status) && row.id !== except)
      .map(({ professionalId, blockedFrom, blockedUntil }) => ({
        professionalId,
        from: blockedFrom,
        to: blockedUntil,
      }));
  }

  upcomingOf(customerIds: readonly string[], now: number): Booked[] {
    return [...this.rows.values()].filter(
      (row) => isActive(row) && row.startsAt > now && customerIds.includes(row.customerId),
    );
  }

  /** Como se conta a alguém. */
  visitOf({ serviceId, professionalId, startsAt }: Booked): Visit {
    const { services, team } = this.#shop;
    return {
      service: services.find(({ id }) => id === serviceId)?.name ?? "?",
      professional: team.find(({ id }) => id === professionalId)?.name ?? "?",
      at: startsAt,
    };
  }
}
