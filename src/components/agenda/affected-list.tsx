import Link from "next/link";
import type { AgendaItem } from "@/components/api/schemas";
import { formatDayAndTime } from "@/lib/format";
import { localDate } from "@/lib/time";

interface AffectedListProps {
  appointments: AgendaItem[];
  timezone: string;
  /** O que mudou: "Estes horários ficaram dentro do bloqueio". */
  reason: string;
}

/**
 * Quem ficou marcado onde não seria mais atendido. O sistema não desmarca ninguém: mostra quem
 * são, e a equipe decide um por um.
 */
export function AffectedList({ appointments, timezone, reason }: AffectedListProps) {
  return (
    <div>
      <p className="rounded-md bg-highlight px-3 py-2.5 text-pretty text-highlight-foreground">
        <strong>{reason}</strong> Eles continuam valendo: remarque ou cancele cada um.
      </p>
      <ul role="list" aria-label="Horários atingidos" className="mt-3 divide-y border-y">
        {appointments.map((appointment) => {
          const date = localDate(appointment.startsAt, timezone);
          return (
            <li key={appointment.id} className="relative py-2.5 hover:bg-muted">
              <Link
                href={`/painel/agenda?data=${date}&agendamento=${appointment.id}`}
                className="font-semibold wrap-anywhere underline underline-offset-4 after:absolute after:inset-0"
              >
                {appointment.customerName ?? "Cliente sem nome"}
              </Link>
              <p className="text-sm wrap-anywhere text-muted-foreground">
                {formatDayAndTime(appointment.startsAt, timezone)} · {appointment.serviceName} ·{" "}
                {appointment.professionalName}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
