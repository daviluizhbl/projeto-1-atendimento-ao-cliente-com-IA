import { cn } from "cn";
import { AgendaButtons } from "@/components/agenda/agenda-actions";
import { OpenAppointment } from "@/components/agenda/open-appointment";
import { fellThrough, isUpcoming, StatusLabel } from "@/components/agenda/status";
import type { AgendaItem } from "@/components/api/schemas";
import { formatDay, formatTime } from "@/lib/format";
import { localDate } from "@/lib/time";
import { DaySummary, Occupancy, type Occupied } from "./day-summary";
import { Bar, EmptyState, PANEL_WIDTH, PanelPage } from "./page";

interface DayAgendaProps {
  /** De quem são os horários: de todos, só da pessoa, ou de ninguém (sem profissional ligado). */
  scope: "all" | "own" | "none";
  today: Date;
  timezone: string;
  items: AgendaItem[];
  professionals: Occupied[];
}

// Compartilhados com o esqueleto: a agenda chega sem nada pular de lugar.
const ROW =
  "grid grid-cols-[3.75rem_minmax(0,1fr)_auto] items-baseline gap-x-3 border-t py-2 lg:gap-x-5 lg:py-2.5";
const COLUMNS = "grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]";

export function DayAgenda({ scope, today, timezone, items, professionals }: DayAgendaProps) {
  return (
    <PanelPage
      title={scope === "own" ? "Sua agenda de hoje" : "Agenda de hoje"}
      titleId="agenda"
      lead={formatDay(today, timezone)}
      actions={<AgendaButtons date={localDate(today, timezone)} />}
    >
      {scope === "none" ? (
        <EmptyAgenda scope={scope} />
      ) : (
        <>
          <DaySummary items={items} professionals={professionals} />
          <div className={cn(COLUMNS, "mt-6")}>
            {items.length > 0 ? (
              // `role` explícito: sem marcador, o Safari deixa de anunciar a lista como lista.
              <ol role="list" aria-labelledby="agenda" className="self-start border-b">
                {items.map((item) => (
                  <AgendaRow
                    key={item.id}
                    item={item}
                    timezone={timezone}
                    showProfessional={scope === "all"}
                  />
                ))}
              </ol>
            ) : (
              <EmptyAgenda scope={scope} />
            )}
            <Occupancy professionals={professionals} />
          </div>
        </>
      )}
    </PanelPage>
  );
}

interface AgendaRowProps {
  item: AgendaItem;
  timezone: string;
  showProfessional: boolean;
}

/**
 * No celular, duas linhas ao lado da hora; em tela larga, uma linha em colunas (os grupos
 * com `lg:contents` se desfazem e cada pedaço vira uma coluna).
 */
function AgendaRow({ item, timezone, showProfessional }: AgendaRowProps) {
  const isAhead = isUpcoming(item.status);

  return (
    <li
      className={cn(
        ROW,
        "relative transition-colors hover:bg-muted",
        showProfessional
          ? "lg:grid-cols-[3.75rem_4.5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_6rem]"
          : "lg:grid-cols-[3.75rem_4.5rem_minmax(0,1.2fr)_minmax(0,2fr)_6rem]",
        !isAhead && "text-muted-foreground",
      )}
    >
      <div className="tabular-nums max-lg:row-span-2 lg:contents">
        <time
          dateTime={item.startsAt.toISOString()}
          className={cn("block text-xl", isAhead && "font-bold")}
        >
          {formatTime(item.startsAt, timezone)}
        </time>
        <span className="block text-sm text-muted-foreground">
          até <time dateTime={item.endsAt.toISOString()}>{formatTime(item.endsAt, timezone)}</time>
        </span>
      </div>
      <p
        className={cn(
          "wrap-anywhere",
          isAhead && "font-semibold",
          // Riscado = não aconteceu. Dá para ver sem ler a situação e sem distinguir cor.
          fellThrough(item.status) && "line-through decoration-1",
        )}
      >
        <OpenAppointment id={item.id}>{item.customerName ?? "Cliente sem nome"}</OpenAppointment>
      </p>
      <p className="text-sm wrap-anywhere max-lg:col-span-2 max-lg:col-start-2 max-lg:row-start-2 lg:contents lg:text-base">
        <span>{item.serviceName}</span>
        {showProfessional && (
          <>
            <span className="lg:hidden"> · </span>
            <span>{item.professionalName}</span>
          </>
        )}
      </p>
      <p className="text-sm">
        <StatusLabel status={item.status} />
      </p>
    </li>
  );
}

const EMPTY_TEXT = {
  all: {
    title: "Nenhum horário marcado para hoje",
    detail: "Quando houver agendamento para hoje, ele aparece aqui.",
  },
  own: {
    title: "Você não tem horários marcados para hoje",
    detail: "Quando alguém agendar com você para hoje, o horário aparece aqui.",
  },
  none: {
    title: "Sua conta ainda não está ligada a uma agenda",
    detail: "Peça a quem administra o negócio para ligar sua conta a um profissional.",
  },
};

const EmptyAgenda = ({ scope }: { scope: DayAgendaProps["scope"] }) => (
  <EmptyState {...EMPTY_TEXT[scope]} />
);

export function DayAgendaSkeleton() {
  return (
    <section className={cn(PANEL_WIDTH, "py-5 lg:py-8")}>
      <p className="sr-only">Carregando a agenda…</p>
      <Bar line="h-8" bar="h-6 w-44" />
      <Bar line="h-6" bar="h-4 w-52" />
      <div className="mt-5 h-18.5 border-y" />
      <div className={cn(COLUMNS, "mt-6")}>
        <div className="border-b">
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className={cn(ROW, "items-center")}>
              <Bar line="h-7" bar="h-5 w-12" />
              <Bar line="h-7" bar="h-4 w-36" />
              <Bar line="h-7" bar="h-3.5 w-16" />
              <Bar line="h-5 lg:hidden" bar="h-3 w-13" />
              <Bar line="h-5 lg:hidden" bar="h-3 w-44" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
