import type { Metadata } from "next";
import { Suspense } from "react";
import { DayAgenda, DayAgendaSkeleton } from "@/components/panel/day-agenda";
import { scheduleScope } from "@/server/modules/auth/principal";
import { listDayAgenda } from "@/server/modules/scheduling/day-agenda";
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
  // Um relógio só: a data do título e a lista não podem cair em dias diferentes à meia-noite.
  const now = new Date();
  const items = await listDayAgenda(principal, now);

  return (
    <DayAgenda
      scope={scheduleScope(principal, "read").kind}
      today={now}
      timezone={principal.tenant.timezone}
      items={items}
    />
  );
}
