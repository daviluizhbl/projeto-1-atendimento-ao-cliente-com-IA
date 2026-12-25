import type { Metadata } from "next";
import { Suspense } from "react";
import { z } from "zod";
import { AgendaActions, AgendaButtons } from "@/components/agenda/agenda-actions";
import { AgendaToolbar, type AgendaPlace } from "@/components/agenda/agenda-toolbar";
import { AgendaBoard, BoardLegend } from "@/components/agenda/board";
import { CancelledList } from "@/components/agenda/cancelled-list";
import { RefreshEvery } from "@/components/api/refresh-every";
import { EmptyState, PanelPage } from "@/components/panel/page";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { addDaysToDate, localDate, weekdayOf } from "@/lib/time";
import { scheduleScope } from "@/server/modules/auth/principal";
import { loadBoard } from "@/server/modules/scheduling/board";
import { date, id } from "@/server/platform/http/fields";
import { loadAgendaSetup } from "../agenda-setup";
import { currentPrincipal } from "../current-principal";

export const metadata: Metadata = { title: "Agenda" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function AgendaPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<AgendaSkeleton />}>
      <Agenda searchParams={searchParams} />
    </Suspense>
  );
}

/** Endereço digitado errado não é motivo de tela de erro: vale o de hoje. */
const placeQuery = z.object({
  data: date.optional().catch(undefined),
  visao: z.enum(["dia", "semana"]).catch("dia"),
  profissional: id.optional().catch(undefined),
  agendamento: id.optional().catch(undefined),
});

async function Agenda({ searchParams }: { searchParams: SearchParams }) {
  const principal = await currentPrincipal();
  const { timezone } = principal.tenant;
  const query = placeQuery.parse(await searchParams);
  const now = new Date();
  const today = localDate(now, timezone);

  if (scheduleScope(principal, "read").kind === "none") {
    return (
      <PanelPage title="Agenda">
        <EmptyState
          title="Sua conta ainda não está ligada a uma agenda"
          detail="Peça a quem administra o negócio para ligar sua conta a um profissional."
        />
      </PanelPage>
    );
  }

  const { setup, visible } = await loadAgendaSetup(principal, today);
  const place: AgendaPlace = {
    date: query.data ?? today,
    view: query.visao,
    // A semana é sempre de um profissional: de sete em sete colunas, ninguém compara três.
    professionalId:
      visible.find(({ id }) => id === query.profissional)?.id ??
      (query.visao === "semana" ? (principal.professionalId ?? visible[0]?.id) : undefined),
  };
  const span = place.view === "semana" ? weekOf(place.date) : { from: place.date, to: place.date };
  const board = await loadBoard(principal, span, place.professionalId ?? null);
  const cancelled = board.appointments.filter(({ status }) => status === "cancelled");

  return (
    <AgendaActions setup={setup} appointmentId={query.agendamento}>
      <RefreshEvery seconds={30} />
      <PanelPage
        title={titleOf(span)}
        actions={<AgendaButtons date={place.date} professionalId={place.professionalId} />}
      >
        <AgendaToolbar place={place} today={today} professionals={visible} />
        <div className="mt-4">
          {board.professionals.length > 0 ? (
            <>
              <AgendaBoard
                key={`${span.from}:${span.to}:${place.professionalId}`}
                {...board}
                by={place.view === "semana" ? "day" : "professional"}
                now={now}
              />
              <BoardLegend />
              <CancelledList appointments={cancelled} timezone={timezone} />
            </>
          ) : (
            <EmptyState
              title="Ninguém atende por aqui ainda"
              detail="A agenda aparece quando houver um profissional ativo no cadastro."
            />
          )}
        </div>
      </PanelPage>
    </AgendaActions>
  );
}

/** De segunda a domingo. */
function weekOf(date: string): { from: string; to: string } {
  const from = addDaysToDate(date, -((weekdayOf(date) + 6) % 7));
  return { from, to: addDaysToDate(from, 6) };
}

const titleOf = ({ from, to }: { from: string; to: string }): string =>
  from === to ? formatDate(from) : `${shortDate(from)} a ${shortDate(to)}`;

const shortDate = (date: string): string => date.split("-").slice(1).reverse().join("/");

function AgendaSkeleton() {
  return (
    <PanelPage title={<Skeleton className="h-8 w-64 max-w-full" />}>
      <p className="sr-only">Carregando a agenda…</p>
      <Skeleton className="h-11 w-full max-w-xl" />
      <Skeleton className="mt-4 h-[calc(100dvh-20rem)] min-h-96 w-full rounded-lg" />
    </PanelPage>
  );
}
