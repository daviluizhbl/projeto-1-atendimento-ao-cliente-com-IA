import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton } from "@/components/panel/page";
import { ReadyAnswers } from "@/components/settings/ready-answers";
import { listReadyAnswers } from "@/server/modules/business/ready-answers";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Respostas prontas" };

export default function ReadyAnswersPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton rows={4} />}>
      <Answers />
    </Suspense>
  );
}

async function Answers() {
  const { tenantId } = await principalWith("ai.manage");
  return (
    <SettingsPage
      title="Respostas prontas"
      lead="Quando o cliente usa uma das palavras, o robô responde exatamente com o seu texto."
    >
      <ReadyAnswers answers={await listReadyAnswers(tenantId)} />
    </SettingsPage>
  );
}
