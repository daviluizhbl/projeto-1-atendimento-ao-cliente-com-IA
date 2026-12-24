import { cn } from "cn";
import { Skeleton } from "@/components/ui/skeleton";
import type { AppointmentStatus } from "@/generated/prisma/enums";
import { formatDay, formatTime } from "@/lib/format";

export interface DayAgendaItem {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  customerName: string | null;
  serviceName: string;
  professionalName: string;
}

interface DayAgendaProps {
  /** De quem são os horários: de todos, só da pessoa, ou de ninguém (sem profissional ligado). */
  scope: "all" | "own" | "none";
  today: Date;
  timezone: string;
  items: DayAgendaItem[];
}

// Compartilhados com o esqueleto: a agenda chega sem nada pular de lugar.
const SECTION = "mx-auto max-w-5xl px-4 py-5 lg:py-8";
const ROW =
  "grid grid-cols-[3.75rem_minmax(0,1fr)_auto] items-baseline gap-x-3 border-t py-2 lg:gap-x-6 lg:py-2.5";

export function DayAgenda({ scope, today, timezone, items }: DayAgendaProps) {
  return (
    <section className={SECTION}>
      <h1 id="agenda" className="text-2xl font-bold">
        {scope === "own" ? "Sua agenda de hoje" : "Agenda de hoje"}
      </h1>
      <p className="text-muted-foreground">{formatDay(today, timezone)}</p>
      {items.length > 0 ? (
        // `role` explícito: sem marcador, o Safari deixa de anunciar a lista como lista.
        <ol role="list" aria-labelledby="agenda" className="mt-4 border-b">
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
    </section>
  );
}

const STATUS_LABELS: Record<AppointmentStatus, string> = {
  pending_confirmation: "A confirmar",
  confirmed: "Confirmado",
  completed: "Concluído",
  no_show: "Faltou",
  cancelled: "Cancelado",
  rescheduled: "Remarcado",
};

interface AgendaRowProps {
  item: DayAgendaItem;
  timezone: string;
  showProfessional: boolean;
}

/**
 * No celular, duas linhas ao lado da hora; em tela larga, uma linha em colunas (os grupos
 * com `lg:contents` se desfazem e cada pedaço vira uma coluna).
 */
function AgendaRow({ item, timezone, showProfessional }: AgendaRowProps) {
  const isUpcoming = item.status === "pending_confirmation" || item.status === "confirmed";
  // Riscado = não aconteceu. Dá para ver sem ler a situação e sem distinguir cor.
  const fellThrough = item.status === "cancelled" || item.status === "no_show";

  return (
    <li
      className={cn(
        ROW,
        showProfessional
          ? "lg:grid-cols-[3.75rem_4.5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_6rem]"
          : "lg:grid-cols-[3.75rem_4.5rem_minmax(0,1.2fr)_minmax(0,2fr)_6rem]",
        !isUpcoming && "text-muted-foreground",
      )}
    >
      <div className="tabular-nums max-lg:row-span-2 lg:contents">
        <time
          dateTime={item.startsAt.toISOString()}
          className={cn("block text-xl", isUpcoming && "font-bold")}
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
          isUpcoming && "font-semibold",
          fellThrough && "line-through decoration-1",
        )}
      >
        {item.customerName ?? "Cliente sem nome"}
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
        <span
          className={cn(
            item.status === "pending_confirmation" &&
              "-mx-1.5 rounded-sm bg-highlight px-1.5 py-0.5 font-semibold text-highlight-foreground",
          )}
        >
          {STATUS_LABELS[item.status]}
        </span>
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

function EmptyAgenda({ scope }: { scope: DayAgendaProps["scope"] }) {
  const { title, detail } = EMPTY_TEXT[scope];
  return (
    <div className="mt-4 border-y py-8">
      <h2 className="text-lg font-semibold text-balance">{title}</h2>
      <p className="mt-1 max-w-prose text-muted-foreground">{detail}</p>
    </div>
  );
}

export function DayAgendaSkeleton() {
  return (
    <section className={SECTION}>
      <p className="sr-only">Carregando a agenda…</p>
      <Bar line="h-8" bar="h-6 w-44" />
      <Bar line="h-6" bar="h-4 w-52" />
      <div className="mt-4 border-b">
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
    </section>
  );
}

/** Uma linha de texto ainda por vir: `line` é a altura da linha, `bar` o que se vê dela. */
function Bar({ line, bar }: { line: string; bar: string }) {
  return (
    <div className={cn("flex items-center", line)}>
      <Skeleton className={bar} />
    </div>
  );
}
