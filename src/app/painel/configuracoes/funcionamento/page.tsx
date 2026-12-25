import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton, Section } from "@/components/panel/page";
import { Closures } from "@/components/settings/closures";
import { HoursForm } from "@/components/settings/hours-form";
import { localDate } from "@/lib/time";
import { getOpeningHours, listClosures } from "@/server/modules/business/opening-hours";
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
  const { tenantId, tenant } = await principalWith("business.manage");
  const today = localDate(new Date(), tenant.timezone);
  const hours = await getOpeningHours(tenantId);
  const closures = await listClosures(tenantId, today);
  return (
    <SettingsPage
      title="Funcionamento"
      lead="Ninguém marca fora destes horários, mesmo que um profissional tenha turno."
    >
      <HoursForm hours={hours} timezone={tenant.timezone} />
      <Section title="Feriados e folgas" detail="Dias inteiros em que o negócio não abre.">
        <Closures closures={closures} today={today} timezone={tenant.timezone} />
      </Section>
    </SettingsPage>
  );
}
