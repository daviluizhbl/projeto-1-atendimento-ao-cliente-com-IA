"use client";

import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { openingsAnswer, type Opening } from "@/components/api/schemas";
import { useApiData } from "@/components/api/use-api-data";
import { useSafeRefresh } from "@/components/api/use-safe-refresh";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, formatDayMonth, formatTime, formatWeekday } from "@/lib/format";
import { addDaysToDate, datesBetween, daysBetween, localDate, minuteOfDay } from "@/lib/time";

/** Duas semanas por vez, em duas linhas de sete. */
const SHOWN_DAYS = 14;

const PERIODS = [
  { name: "Manhã", until: 12 * 60 },
  { name: "Tarde", until: 18 * 60 },
  { name: "Noite", until: 24 * 60 },
];

interface DayTimePickerProps {
  slug: string;
  /** De onde vêm os horários livres de um período. */
  openingsUrl: (span: { from: string; to: string }) => string;
  timezone: string;
  /** Hoje, no calendário do negócio. */
  today: string;
  /** O dia em que o calendário abre. Sem ele, o primeiro com horário livre. */
  initialDate?: string;
  /** Até quantos dias à frente dá para marcar. */
  maxAdvanceDays: number;
  /** O horário que a pessoa já tem: mudar para ele mesmo não muda nada. */
  current?: Date;
  onChoose: (opening: Opening) => void;
}

/** Os dias que têm horário livre e, do dia escolhido, os horários. */
export function DayTimePicker({
  slug,
  openingsUrl,
  timezone,
  today,
  initialDate = today,
  maxAdvanceDays,
  current,
  onChoose,
}: DayTimePickerProps) {
  const refresh = useSafeRefresh(`/api/public/${slug}`);
  const [from, setFrom] = useState(() => {
    const ahead = Math.min(daysBetween(today, initialDate), maxAdvanceDays);
    return addDaysToDate(today, Math.floor(Math.max(0, ahead) / SHOWN_DAYS) * SHOWN_DAYS);
  });
  const [picked, setPicked] = useState(initialDate);
  const lastDate = addDaysToDate(today, maxAdvanceDays);
  const end = addDaysToDate(from, SHOWN_DAYS - 1);
  const to = end < lastDate ? end : lastDate;

  const { data, failure, isLoading, retry } = useApiData(openingsUrl({ from, to }), openingsAnswer);
  const free = (data?.openings ?? []).filter(
    ({ startsAt }) => startsAt.getTime() !== current?.getTime(),
  );
  const openings = groupByDate(free, timezone);
  const [firstOpen = null] = openings.keys();
  const date = openings.has(picked) ? picked : firstOpen;
  const hasMore = to < lastDate;

  return (
    <div className="grid gap-6">
      <div>
        <div className="mb-2 flex items-center">
          <p className="flex-1 font-semibold">
            {formatDayMonth(from)} a {formatDayMonth(to)}
          </p>
          <PageButton
            label="Dias anteriores"
            isOff={from === today}
            onClick={() => setFrom(addDaysToDate(from, -SHOWN_DAYS))}
          >
            <ChevronLeft size={22} />
          </PageButton>
          <PageButton
            label="Próximos dias"
            isOff={!hasMore}
            onClick={() => setFrom(addDaysToDate(from, SHOWN_DAYS))}
          >
            <ChevronRight size={22} />
          </PageButton>
        </div>
        <div role="group" aria-label="Dia" className="grid grid-cols-7 gap-1">
          {datesBetween(from, to).map((day) =>
            isLoading ? (
              <Skeleton key={day} className="h-14" />
            ) : (
              <DayButton
                key={day}
                date={day}
                isToday={day === today}
                isOpen={openings.has(day)}
                isChosen={day === date}
                onChoose={() => setPicked(day)}
              />
            ),
          )}
        </div>
      </div>
      {failure ? (
        <div role="alert" className="grid justify-items-start gap-3">
          <p className="text-pretty text-destructive">{failure.message}</p>
          <Button
            variant="outline"
            onClick={() => {
              // A página inteira: o serviço pode ter saído do catálogo, e a visita, vencido.
              void refresh();
              retry();
            }}
          >
            Tentar de novo
          </Button>
        </div>
      ) : isLoading ? (
        <div>
          <p className="sr-only">Procurando horários…</p>
          <Skeleton className="h-36" />
        </div>
      ) : date === null ? (
        <div className="grid justify-items-start gap-3">
          <p className="text-pretty">
            Nenhum horário livre de {formatDayMonth(from)} a {formatDayMonth(to)}.
          </p>
          {hasMore && (
            <Button variant="outline" onClick={() => setFrom(addDaysToDate(from, SHOWN_DAYS))}>
              Ver os próximos dias
            </Button>
          )}
        </div>
      ) : (
        <Times date={date} openings={openings.get(date) ?? []} {...{ timezone, onChoose }} />
      )}
    </div>
  );
}

interface PageButtonProps {
  label: string;
  /** Não há para onde ir: o botão guarda o lugar, e o foco de quem usa o teclado. */
  isOff: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

const PageButton = ({ label, isOff, onClick, children }: PageButtonProps) => (
  <Button
    variant="ghost"
    size="icon"
    aria-label={label}
    aria-disabled={isOff}
    className="aria-disabled:cursor-default aria-disabled:opacity-35"
    onClick={() => !isOff && onClick()}
  >
    {children}
  </Button>
);

interface DayButtonProps {
  date: string;
  isToday: boolean;
  isOpen: boolean;
  isChosen: boolean;
  onChoose: () => void;
}

const DayButton = ({ date, isToday, isOpen, isChosen, onChoose }: DayButtonProps) => (
  <button
    type="button"
    disabled={!isOpen}
    aria-pressed={isChosen}
    aria-label={isToday ? `Hoje, ${formatDate(date)}` : formatDate(date)}
    onClick={onChoose}
    className={cn(
      "grid h-14 content-center justify-items-center rounded-md border leading-tight tabular-nums transition-colors select-none",
      isChosen
        ? "border-primary bg-primary text-primary-foreground"
        : "cursor-pointer border-input hover:border-foreground hover:bg-muted",
      "disabled:cursor-default disabled:border-transparent disabled:bg-transparent disabled:text-muted-foreground",
    )}
  >
    <span className="text-xs">{isToday ? "hoje" : formatWeekday(date)}</span>
    <span className={cn("text-lg", isOpen && "font-bold")}>{Number(date.slice(-2))}</span>
  </button>
);

interface TimesProps {
  date: string;
  openings: Opening[];
  timezone: string;
  onChoose: (opening: Opening) => void;
}

function Times({ date, openings, timezone, onChoose }: TimesProps) {
  const id = useId();
  const periods = PERIODS.map(({ name, until }, index) => {
    const since = PERIODS[index - 1]?.until ?? 0;
    return {
      name,
      openings: openings.filter(({ startsAt }) => {
        const minute = minuteOfDay(startsAt, timezone);
        return since <= minute && minute < until;
      }),
    };
  });
  return (
    <section aria-labelledby={id} className="grid gap-4">
      <h3 id={id} className="font-semibold">
        {formatDate(date)}
      </h3>
      {periods
        .filter((period) => period.openings.length > 0)
        .map(({ name, openings: free }) => (
          <div key={name} role="group" aria-label={name}>
            <p className="mb-1.5 text-sm text-muted-foreground">{name}</p>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {free.map((opening) => (
                <button
                  key={opening.startsAt.toISOString()}
                  type="button"
                  onClick={() => onChoose(opening)}
                  className="h-12 cursor-pointer rounded-md border border-input font-semibold tabular-nums transition-colors select-none hover:border-primary hover:bg-primary hover:text-primary-foreground"
                >
                  {formatTime(opening.startsAt, timezone)}
                </button>
              ))}
            </div>
          </div>
        ))}
    </section>
  );
}

/** Na ordem em que vieram: do mais cedo ao mais tarde. */
function groupByDate(openings: Opening[], timezone: string): Map<string, Opening[]> {
  const byDate = new Map<string, Opening[]>();
  for (const opening of openings) {
    const date = localDate(opening.startsAt, timezone);
    byDate.set(date, [...(byDate.get(date) ?? []), opening]);
  }
  return byDate;
}
