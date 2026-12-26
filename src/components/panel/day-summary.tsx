import { cn } from "cn";
import type { AgendaItem } from "@/components/api/schemas";
import { formatDuration } from "@/lib/format";
import { fellThrough } from "@/components/agenda/status";

/** Quanto do dia de alguém dava para atender, e quanto disso está marcado. */
export interface Occupied {
  id: string;
  name: string;
  availableMinutes: number;
  bookedMinutes: number;
}

interface DaySummaryProps {
  items: AgendaItem[];
  professionals: Occupied[];
}

/** O dia em quatro números. */
export function DaySummary({ items, professionals }: DaySummaryProps) {
  const count = (status: AgendaItem["status"]) =>
    items.filter((item) => item.status === status).length;
  const available = sum(professionals.map(({ availableMinutes }) => availableMinutes));
  const booked = sum(professionals.map(({ bookedMinutes }) => bookedMinutes));
  const unconfirmed = count("pending_confirmation");

  return (
    <dl className="grid grid-cols-[repeat(4,auto)] divide-x border-y sm:grid-cols-4">
      <Figure label="Marcados" value={items.filter(({ status }) => !fellThrough(status)).length} />
      <Figure label="A confirmar" value={unconfirmed} isWaiting={unconfirmed > 0} />
      <Figure label="Faltas" value={count("no_show")} />
      <Figure
        label="Ocupação"
        value={available > 0 ? `${Math.round((booked / available) * 100)}%` : "–"}
      />
    </dl>
  );
}

interface FigureProps {
  label: string;
  value: React.ReactNode;
  /** Espera por alguém da equipe. */
  isWaiting?: boolean;
}

const Figure = ({ label, value, isWaiting = false }: FigureProps) => (
  <div className="flex flex-col-reverse px-3 py-2.5 first:pl-0 last:pr-0 sm:px-5">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="text-2xl leading-8 font-bold tabular-nums">
      <span className={cn(isWaiting && "-mx-1.5 rounded-sm bg-highlight px-1.5")}>{value}</span>
    </dd>
  </div>
);

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** A ocupação de cada um, com as barras alinhadas para comparar. */
export function Occupancy({ professionals }: { professionals: Occupied[] }) {
  if (professionals.length === 0) return null;
  return (
    <section aria-labelledby="ocupacao">
      <h2 id="ocupacao" className="font-semibold">
        Ocupação por profissional
      </h2>
      <ul role="list" className="mt-3 grid grid-cols-1 gap-4 sm:max-lg:grid-cols-2">
        {professionals.map((professional) => (
          <OccupancyRow key={professional.id} professional={professional} />
        ))}
      </ul>
    </section>
  );
}

function OccupancyRow({
  professional: { name, availableMinutes, bookedMinutes },
}: {
  professional: Occupied;
}) {
  const isOff = availableMinutes === 0;
  const percent = isOff ? 0 : Math.round((bookedMinutes / availableMinutes) * 100);
  return (
    <li>
      <p className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate">{name}</span>
        <span className={cn("shrink-0 tabular-nums", isOff ? "text-sm" : "font-semibold")}>
          {isOff ? "Não atende hoje" : `${percent}%`}
        </span>
      </p>
      {!isOff && (
        <>
          <div
            role="meter"
            aria-label={`Ocupação de ${name}`}
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-1.5 h-2 overflow-hidden rounded-full bg-border"
          >
            <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatDuration(bookedMinutes)} de {formatDuration(availableMinutes)}
          </p>
        </>
      )}
    </li>
  );
}
