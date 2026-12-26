import { randomUUID } from "node:crypto";
import { addDays } from "date-fns";
import type { TenantDb } from "@/server/platform/db";
import { findOutsideWorkingTime } from "./affected";
import { lockAgendas } from "./agenda-data";
import type { AgendaItem } from "./agenda-item";
import { publishRelease } from "./release";

/** Mais longe que qualquer janela da lista de espera. */
const RELEASED_DAYS = 366;

/**
 * Molde do que muda quando alguém pode atender: turno, funcionamento, feriado, fuso. Trava as
 * agendas antes de tudo, grava, avisa a lista de espera e devolve os agendamentos que ficaram
 * fora do expediente.
 */
export async function changeWorkingTime(
  db: TenantDb,
  tenantId: string,
  professionalIds: readonly string[],
  now: Date,
  write: () => Promise<void>,
): Promise<AgendaItem[]> {
  await lockAgendas(db, professionalIds);
  await write();
  await releaseAgendas(db, tenantId, professionalIds, now);
  return findOutsideWorkingTime(db, tenantId, professionalIds, now);
}

/** Pode ter aberto horário em qualquer dia: a lista de espera procura de hoje em diante. */
export const releaseAgendas = (
  db: TenantDb,
  tenantId: string,
  professionalIds: readonly string[],
  now: Date,
): Promise<void> => {
  const occupant = `working_time:${randomUUID()}`;
  const until = addDays(now, RELEASED_DAYS);
  return publishRelease(
    db,
    tenantId,
    professionalIds.map((professionalId) => ({ professionalId, from: now, until, occupant })),
    now,
  );
};

/** Toda a equipe, inclusive quem saiu: o que é do negócio inteiro vale para a agenda de todos. */
export async function listProfessionalIds(db: TenantDb, tenantId: string): Promise<string[]> {
  const professionals = await db.professional.findMany({
    where: { tenantId },
    select: { id: true },
  });
  return professionals.map(({ id }) => id);
}
