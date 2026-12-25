"use client";

import { cn } from "cn";
import { CalendarPlus } from "lucide-react";
import { useAgendaActions } from "@/components/agenda/agenda-actions";
import { OpenAppointment } from "@/components/agenda/open-appointment";
import { fellThrough, isUpcoming, StatusLabel } from "@/components/agenda/status";
import type { AgendaItem } from "@/components/api/schemas";
import { Button } from "@/components/ui/button";
import { formatDayAndTime } from "@/lib/format";

interface CustomerVisitsProps {
  appointments: AgendaItem[];
  timezone: string;
}

export function CustomerVisits({ appointments, timezone }: CustomerVisitsProps) {
  if (appointments.length === 0) {
    return <p className="border-y py-4 text-muted-foreground">Nenhum horário marcado até hoje.</p>;
  }
  return (
    <ul role="list" aria-label="Horários do cliente" className="divide-y border-y">
      {appointments.map(({ id, startsAt, status, serviceName, professionalName }) => (
        <li
          key={id}
          className={cn(
            "relative flex items-baseline gap-4 py-2.5 transition-colors hover:bg-muted",
            !isUpcoming(status) && "text-muted-foreground",
          )}
        >
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "tabular-nums first-letter:uppercase",
                isUpcoming(status) && "font-semibold",
                fellThrough(status) && "line-through decoration-1",
              )}
            >
              <OpenAppointment id={id}>{formatDayAndTime(startsAt, timezone)}</OpenAppointment>
            </p>
            <p className="text-sm wrap-anywhere">
              {serviceName} · {professionalName}
            </p>
          </div>
          <p className="pr-1.5 text-sm">
            <StatusLabel status={status} />
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Só para quem pode marcar em alguma agenda. */
export function BookForCustomer({ customer }: { customer: { id: string; label: string } }) {
  const { setup, open } = useAgendaActions();
  if (setup.professionals.length === 0) return null;
  return (
    <Button onClick={() => open({ kind: "booking", prefill: { customer } })}>
      <CalendarPlus size={20} />
      Marcar horário
    </Button>
  );
}
