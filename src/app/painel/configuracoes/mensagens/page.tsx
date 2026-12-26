import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton, Section } from "@/components/panel/page";
import { Channels } from "@/components/settings/channels";
import { DailyLimitForm } from "@/components/settings/daily-limit-form";
import { QuietHoursForm } from "@/components/settings/policies-form";
import { ReminderRulesForm } from "@/components/settings/reminder-rules-form";
import { getPolicies, listReminderRules } from "@/server/modules/business/policies";
import { listChannels } from "@/server/modules/messaging/channels";
import { getDailyUsage } from "@/server/modules/messaging/daily-limit";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "WhatsApp e lembretes" };

export default function MessagesPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Messages />
    </Suspense>
  );
}

async function Messages() {
  const { tenantId } = await principalWith("business.manage");
  const channels = await listChannels(tenantId);
  const rules = await listReminderRules(tenantId);
  const policies = await getPolicies(tenantId);
  return (
    <SettingsPage title="WhatsApp e lembretes">
      <Section
        title="Número do WhatsApp"
        detail="Desligado, nada chega nem sai por ele: param o robô, os lembretes e o código que o cliente recebe para marcar pela página pública. O painel continua."
      >
        <Channels channels={channels} />
      </Section>
      <Section
        title="Lembretes"
        detail="Vale para o que for marcado a partir de agora. Tirar um lembrete, ou mudar o prazo dele, cala os que já estavam programados: quem já marcou não recebe outro no lugar."
      >
        <ReminderRulesForm rules={rules} />
      </Section>
      <Section title="Silêncio à noite">
        <QuietHoursForm policies={policies} />
      </Section>
      <Section
        title="Limite por dia"
        detail="O WhatsApp cobra por lembrete, aviso, oferta e código. Passou do limite, o que faltava sair aparece em Situação, para você decidir se reenvia. A resposta dentro de uma conversa não conta."
      >
        <DailyLimitForm usage={await getDailyUsage(tenantId)} />
      </Section>
    </SettingsPage>
  );
}
