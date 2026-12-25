"use client";

import { cn } from "cn";
import { useId } from "react";
import type { Failure } from "@/components/api/call-api";
import type { Opening } from "@/components/api/schemas";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDayAndTime, formatTime } from "@/lib/format";

interface TimeChoiceProps {
  label: string;
  openings: Opening[] | undefined;
  failure?: Failure;
  retry?: () => void;
  timezone: string;
  /** O instante escolhido, em ISO. */
  value: string | null;
  onChange: (startsAt: Date) => void;
  /** Quando não há nenhum. */
  emptyText: React.ReactNode;
  /** Para horários de dias diferentes. */
  withDay?: boolean;
  className?: string;
}

/** Horários livres para escolher um. As setas do teclado passam de um para o outro. */
export function TimeChoice({
  label,
  openings,
  failure,
  retry,
  timezone,
  value,
  onChange,
  emptyText,
  withDay = false,
  className,
}: TimeChoiceProps) {
  const name = useId();
  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="mb-1.5 text-base font-semibold">{label}</legend>
      {failure ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 text-destructive">
          <span className="text-pretty">{failure.message}</span>
          {retry && (
            <Button size="sm" variant="outline" type="button" onClick={retry}>
              Tentar de novo
            </Button>
          )}
        </div>
      ) : openings === undefined ? (
        <Chips>
          <span className="sr-only">Procurando horários…</span>
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-18" />
          ))}
        </Chips>
      ) : openings.length === 0 ? (
        <p className="text-pretty text-muted-foreground">{emptyText}</p>
      ) : (
        <Chips>
          {openings.map(({ startsAt }) => (
            <label
              key={startsAt.toISOString()}
              className="flex h-11 min-w-18 cursor-pointer items-center justify-center rounded-md border border-input px-3 font-semibold tabular-nums transition-colors select-none hover:border-foreground has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
            >
              <input
                type="radio"
                name={name}
                className="sr-only"
                checked={value === startsAt.toISOString()}
                onChange={() => onChange(startsAt)}
              />
              {withDay ? formatDayAndTime(startsAt, timezone) : formatTime(startsAt, timezone)}
            </label>
          ))}
        </Chips>
      )}
    </fieldset>
  );
}

/** Com muitos horários, a lista rola em vez de empurrar o botão para longe. */
const Chips = ({ children }: { children: React.ReactNode }) => (
  <div className="-m-1 flex max-h-54 flex-wrap gap-2 overflow-y-auto p-1">{children}</div>
);
