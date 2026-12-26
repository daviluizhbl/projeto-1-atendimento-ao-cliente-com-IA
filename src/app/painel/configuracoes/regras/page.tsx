import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton } from "@/components/panel/page";
import { PoliciesForm } from "@/components/settings/policies-form";
import { getPolicies } from "@/server/modules/business/policies";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Regras de agendamento" };

export default function PoliciesPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton rows={4} />}>
      <PoliciesSettings />
    </Suspense>
  );
}

async function PoliciesSettings() {
  const { tenantId } = await principalWith("business.manage");
  return (
    <SettingsPage
      title="Regras de agendamento"
      lead="Valem para o cliente, no WhatsApp e na página pública. A equipe pode tudo pelo painel."
    >
      <PoliciesForm policies={await getPolicies(tenantId)} />
    </SettingsPage>
  );
}
