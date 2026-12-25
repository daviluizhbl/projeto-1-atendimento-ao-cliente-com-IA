import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton, Section } from "@/components/panel/page";
import { Closures } from "@/components/settings/closures";
import { HoursForm } from "@/components/settings/hours-form";
import { getOpeningHours, listClosures } from "@/server/modules/business/opening-hours";
import { loadAgendaSetup } from "../../agenda-setup";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Funcionamento" };

export default function OpeningHoursPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton rows={7} />}>
      <OpeningHours />
    </Suspense>
  );
}

async function OpeningHours() {
  const principal = await principalWith("business.manage");
  const { setup } = await loadAgendaSetup(principal);
  const hours = await getOpeningHours(principal.tenantId);
  const closures = await listClosures(principal.tenantId, setup.today);
  return (
    <SettingsPage
      title="Funcionamento"
      lead="Ninguém marca fora destes horários, mesmo que um profissional tenha turno."
    >
      <HoursForm hours={hours} setup={setup} />
      <Section title="Feriados e folgas" detail="Dias inteiros em que o negócio não abre.">
        <Closures closures={closures} setup={setup} />
      </Section>
    </SettingsPage>
  );
}
