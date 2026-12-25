import type { AgendaItem } from "@/components/api/schemas";
import { formatDayAndTime } from "@/lib/format";
import { OpenAppointment } from "./open-appointment";

interface CancelledListProps {
  appointments: AgendaItem[];
  timezone: string;
}

/** Quem desmarcou no período. No quadro, taparia quem entrou no lugar. */
export function CancelledList({ appointments, timezone }: CancelledListProps) {
  if (appointments.length === 0) return null;
  return (
    <div className="mt-8">
      <h2 id="cancelados" className="text-lg font-semibold">
        Cancelados
      </h2>
      <ul role="list" aria-labelledby="cancelados" className="mt-2 divide-y border-y">
        {appointments.map((appointment) => (
          <li key={appointment.id} className="relative py-2.5 hover:bg-muted">
            <span className="line-through decoration-1">
              <OpenAppointment id={appointment.id}>
                {appointment.customerName ?? "Cliente sem nome"}
              </OpenAppointment>
            </span>
            <p className="text-sm wrap-anywhere text-muted-foreground">
              {formatDayAndTime(appointment.startsAt, timezone)} · {appointment.serviceName} ·{" "}
              {appointment.professionalName}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
