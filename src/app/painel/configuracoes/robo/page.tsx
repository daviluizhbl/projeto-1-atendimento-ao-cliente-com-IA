import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton } from "@/components/panel/page";
import { AiForm } from "@/components/settings/ai-form";
import { getAiSettings } from "@/server/modules/ai/settings";
import { defaultMessages } from "@/server/modules/conversations/default-messages";
import { describeServices } from "@/server/modules/health/services";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Robô" };

export default function AiPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Ai />
    </Suspense>
  );
}

async function Ai() {
  const { tenantId, tenant } = await principalWith("ai.manage");
  const settings = await getAiSettings(tenantId);
  return (
    <SettingsPage
      title="Robô"
      lead="Ele entende e sugere. Quem confere horário, preço e regra é o sistema, e nada é marcado sem o “sim” do cliente."
    >
      <AiForm
        settings={settings}
        defaults={defaultMessages(tenant.name, settings.assistantName)}
        platform={describeServices().ai}
      />
    </SettingsPage>
  );
}
