import { localDate } from "@/lib/time";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { DeliveryError, type MessageContent } from "./provider";

// O que parte do negócio é mensagem paga. Os limites por telefone e por endereço não seguram um
// ataque vindo de muitos: quem segura a conta é este teto, contado no banco, com ou sem Redis.

/** Metade: quem pede códigos em massa não pode calar os lembretes de quem já marcou. */
const codesAllowed = (limit: number): number => Math.floor(limit / 2);

/** O dia chegou ao teto. Insistir hoje não adianta: a equipe decide se aumenta e reenvia. */
export class DailyLimitError extends DeliveryError {
  constructor() {
    super("daily_message_limit", "refused");
  }
}

/** Uma vez usada, para devolver se a mensagem não sair. */
export interface Place {
  tenantId: string;
  day: Date;
  isCode: boolean;
  eventId?: string;
}

/**
 * Usa uma vez do dia, ou lança se não há mais. Nulo: esta mensagem não é paga, ou já contou hoje
 * em outra tentativa do mesmo evento. Sem isso, uma hora de provedor lento gastaria o dia todo.
 */
export async function takePlace(
  tenantId: string,
  { kind }: MessageContent,
  now: Date,
  eventId?: string,
): Promise<Place | null> {
  if (kind === "text") return null;
  const isCode = kind === "verification_code";
  return withTenant(tenantId, async (db) => {
    const { day, limit } = await readLimit(db, tenantId, now);
    if (eventId && !(await markCounted(db, tenantId, eventId, day))) return null;
    await db.dailyMessages.createMany({ data: { tenantId, day }, skipDuplicates: true });
    const hasRoom = { sent: { lt: limit }, ...(isCode && { codes: { lt: codesAllowed(limit) } }) };
    // Conferir e contar na mesma escrita: dois ao mesmo tempo não passam juntos do teto.
    const { count } = await db.dailyMessages.updateMany({
      where: { tenantId, day, ...hasRoom },
      data: { sent: { increment: 1 }, ...(isCode && { codes: { increment: 1 } }) },
    });
    if (count === 0) throw new DailyLimitError();
    return { tenantId, day, isCode, eventId };
  });
}

/** Falso se este evento já contou neste dia. */
async function markCounted(
  db: TenantDb,
  tenantId: string,
  id: string,
  day: Date,
): Promise<boolean> {
  const { count } = await db.outboxEvent.updateMany({
    where: { tenantId, id, OR: [{ countedOn: null }, { countedOn: { not: day } }] },
    data: { countedOn: day },
  });
  return count > 0;
}

export async function giveBack({ tenantId, day, isCode, eventId }: Place): Promise<void> {
  await withTenant(tenantId, async (db) => {
    if (eventId) {
      const where = { tenantId, id: eventId, countedOn: day };
      await db.outboxEvent.updateMany({ where, data: { countedOn: null } });
    }
    await db.dailyMessages.updateMany({
      where: { tenantId, day },
      data: { sent: { decrement: 1 }, ...(isCode && { codes: { decrement: 1 } }) },
    });
  });
}

/** O que não sai mais hoje: nada do que é pago, ou só os códigos da página pública. */
export type Exhausted = "all" | "codes";

export interface DailyUsage {
  limit: number;
  sent: number;
  codes: number;
  exhausted: Exhausted | null;
}

export const getDailyUsage = (tenantId: string, now = new Date()): Promise<DailyUsage> =>
  withTenant(tenantId, (db) => readDailyUsage(db, tenantId, now));

export async function readDailyUsage(
  db: TenantDb,
  tenantId: string,
  now: Date,
): Promise<DailyUsage> {
  const { day, limit } = await readLimit(db, tenantId, now);
  const today = await db.dailyMessages.findUnique({ where: { tenantId_day: { tenantId, day } } });
  const { sent, codes } = today ?? { sent: 0, codes: 0 };
  const noMoreCodes = codes >= codesAllowed(limit) ? "codes" : null;
  return { limit, sent, codes, exhausted: sent >= limit ? "all" : noMoreCodes };
}

/** O dia vira à meia-noite do negócio, e não à do servidor. */
async function readLimit(db: TenantDb, tenantId: string, now: Date) {
  const { dailyMessageLimit, tenant } = await db.tenantSettings.findUniqueOrThrow({
    where: { tenantId },
    select: { dailyMessageLimit: true, tenant: { select: { timezone: true } } },
  });
  return { day: new Date(localDate(now, tenant.timezone)), limit: dailyMessageLimit };
}
