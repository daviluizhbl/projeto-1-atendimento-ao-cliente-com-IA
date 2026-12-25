import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import type { TenantDb } from "@/server/platform/db";
import { loadBusiness, type Business } from "../business";

/** Ninguém recebe oferta de madrugada: o horário liberado espera o silêncio acabar. */
export const untilQuietEnds = async (
  db: TenantDb,
  { tenantId, now }: { tenantId: string; now: Date },
): Promise<Date | null> => endOfQuiet(await loadBusiness(db, tenantId), now);

/** Quando o silêncio acaba, ou nulo se não estamos nele. */
export function endOfQuiet(
  {
    timezone,
    quietFromMinute: from,
    quietUntilMinute: until,
  }: Pick<Business, "timezone" | "quietFromMinute" | "quietUntilMinute">,
  now: Date,
): Date | null {
  const today = localDate(now, timezone);
  const start = instantAt(today, from, timezone);
  const end = instantAt(today, until, timezone);
  if (from <= until) return start <= now && now < end ? end : null;
  // Atravessa a meia-noite: ou ainda é a noite de ontem, ou a de hoje já começou.
  if (now < end) return end;
  return now < start ? null : instantAt(addDaysToDate(today, 1), until, timezone);
}
