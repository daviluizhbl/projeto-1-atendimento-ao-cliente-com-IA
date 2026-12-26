import type { Metadata } from "next";
import { Suspense } from "react";
import { AgendaActions } from "@/components/agenda/agenda-actions";
import { RefreshEvery } from "@/components/api/refresh-every";
import { DayAgenda, DayAgendaSkeleton } from "@/components/panel/day-agenda";
import { localDate } from "@/lib/time";
import { scheduleScope } from "@/server/modules/auth/principal";
import { loadBoard } from "@/server/modules/scheduling/board";
import { loadAgendaSetup } from "./agenda-setup";
import { currentPrincipal } from "./current-principal";

export const metadata: Metadata = { title: "Agenda de hoje" };

export default function PainelPage() {
  return (
    <Suspense fallback={<DayAgendaSkeleton />}>
      <TodayAgenda />
    </Suspense>
  );
}

async function TodayAgenda() {
  const principal = await currentPrincipal();
  const { timezone } = principal.tenant;
  // Um relógio só: a data do título e a lista não podem cair em dias diferentes à meia-noite.
  const now = new Date();
  const today = localDate(now, timezone);
  const { setup } = await loadAgendaSetup(principal, today);
  const board = await loadBoard(principal, { from: today, to: today });

  return (
    <AgendaActions setup={setup}>
      <RefreshEvery seconds={30} />
      <DayAgenda
        scope={scheduleScope(principal, "read").kind}
        today={now}
        timezone={timezone}
        items={board.appointments}
        professionals={board.professionals.map(({ id, name, days: [day] }) => ({
          id,
          name,
          availableMinutes: day?.availableMinutes ?? 0,
          bookedMinutes: day?.bookedMinutes ?? 0,
        }))}
      />
    </AgendaActions>
  );
}
