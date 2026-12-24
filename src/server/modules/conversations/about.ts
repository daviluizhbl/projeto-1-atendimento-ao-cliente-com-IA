import { formatShortDay, formatTime } from "@/lib/format";
import { addDaysToDate, localDate } from "@/lib/time";
import { withTenant } from "@/server/platform/db";
import { describePrice, type Desk } from "./flow";
import { MAX_OPTIONS } from "./state";

const CLOSURE_DAYS = 30;

export const describePrices = ({ catalog }: Desk): string =>
  ["Nossos preços:", ...catalog.services.slice(0, MAX_OPTIONS).map(describePrice)].join("\n");

/** O expediente da semana e os próximos dias fechados. */
export async function describeHours({ tenantId, catalog, now }: Desk): Promise<string> {
  const today = localDate(now, catalog.business.timezone);
  const { hours, closures } = await withTenant(tenantId, async (db) => ({
    hours: await db.businessHour.findMany({
      where: { tenantId },
      orderBy: { startMinute: "asc" },
      select: { weekday: true, startMinute: true, endMinute: true },
    }),
    closures: await db.businessClosure.findMany({
      where: {
        tenantId,
        date: { gte: new Date(today), lte: new Date(addDaysToDate(today, CLOSURE_DAYS)) },
      },
      orderBy: { date: "asc" },
      select: { date: true },
    }),
  }));

  const days = [1, 2, 3, 4, 5, 6, 0].flatMap((weekday) => {
    const intervals = hours.filter((interval) => interval.weekday === weekday);
    if (intervals.length === 0) return [];
    const open = intervals.map((each) => `${clock(each.startMinute)} às ${clock(each.endMinute)}`);
    return [`${nameOf(weekday)}: ${open.join(" e ")}`];
  });
  const closed = closures.map(({ date }) => formatShortDay(date, "UTC"));
  return [
    "Nosso horário de atendimento:",
    ...days,
    ...(closed.length > 0 ? [`Fechado em ${closed.join("; ")}`] : []),
  ].join("\n");
}

/** 540 é "09:00". */
const clock = (minuteOfDay: number): string => formatTime(new Date(minuteOfDay * 60_000), "UTC");

/** 1º de janeiro de 2023 caiu em um domingo. */
const nameOf = (weekday: number): string =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long" }).format(
    Date.UTC(2023, 0, 1 + weekday),
  );
