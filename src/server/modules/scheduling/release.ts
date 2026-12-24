import { publish } from "@/server/modules/outbox/events";
import type { TenantDb } from "@/server/platform/db";

interface ReleasedTime {
  professionalId: string;
  from: Date;
  until: Date;
  /** O que ocupava o horário, ex.: `appointment:<id>`. */
  occupant: string;
}

/** Avisa a lista de espera de que estes horários voltaram a ficar livres. */
export async function publishRelease(
  db: TenantDb,
  tenantId: string,
  released: readonly ReleasedTime[],
  now: Date,
): Promise<void> {
  await publish(
    db,
    tenantId,
    released
      .filter(({ until }) => until > now)
      .map(({ professionalId, from, until, occupant }) => ({
        type: "agenda.released",
        payload: { professionalId, from: from.toISOString(), until: until.toISOString() },
        subject: `${occupant}:${professionalId}`,
      })),
  );
}
