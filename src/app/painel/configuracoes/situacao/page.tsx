import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton, Section } from "@/components/panel/page";
import { StatusList, type StatusItem } from "@/components/settings/status-list";
import { StuckEvents } from "@/components/settings/stuck-events";
import { Skeleton } from "@/components/ui/skeleton";
import { getAiSettings } from "@/server/modules/ai/settings";
import { checkHealth } from "@/server/modules/health/check-health";
import { describeServices } from "@/server/modules/health/services";
import { listChannels } from "@/server/modules/messaging/channels";
import { listStuckEvents } from "@/server/modules/outbox/stuck-events";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Situação" };

export default function StatusPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Status />
    </Suspense>
  );
}

async function Status() {
  const { tenantId, tenant } = await principalWith("business.manage");
  const { events, total } = await listStuckEvents(tenantId);
  return (
    <SettingsPage title="Situação">
      <Section
        title="Envios que não chegaram"
        detail="O sistema tentou várias vezes e desistiu, ou o WhatsApp avisou que não entregou. Ao tentar de novo, ele confere antes se ainda faz sentido: lembrete de ontem não sai, nem resposta de uma conversa que já seguiu."
      >
        <StuckEvents events={events} total={total} timezone={tenant.timezone} />
      </Section>
      <Section title="O que está ligado">
        <Suspense fallback={<Skeleton className="h-64" />}>
          <Services tenantId={tenantId} />
        </Suspense>
      </Section>
    </SettingsPage>
  );
}

const SERVICE_TEXT = {
  ai: {
    real: "Ligada",
    fake: "Demonstração: respostas simuladas",
    off: "Desligada: o robô atende pelo menu",
  },
  email: {
    real: "Ligado",
    fake: "Demonstração: nenhum e-mail chega",
    off: "Desligado: convites e senha nova não saem",
  },
};

async function Services({ tenantId }: { tenantId: string }) {
  const { checks } = await checkHealth();
  const { ai, whatsapp, email } = describeServices();
  const { enabled: isAiWanted } = await getAiSettings(tenantId);
  const channel = (await listChannels(tenantId)).find(({ active }) => active);
  const isDemo = channel?.provider === "fake";
  const isWhatsappOn = channel !== undefined && !isDemo && whatsapp === "real";

  const items: StatusItem[] = [
    {
      name: "Envios automáticos",
      detail: "Lembretes, avisos e respostas do robô",
      state: checks.queue === "ok" ? "ok" : "problem",
      text: checks.queue === "ok" ? "Em dia" : "Atrasados: o processo de envio parou",
    },
    {
      name: "WhatsApp",
      state: isWhatsappOn ? "ok" : "off",
      text: isWhatsappOn
        ? "Ligado"
        : isDemo
          ? "Demonstração: nenhuma mensagem sai"
          : "Desligado: nada chega nem sai",
    },
    {
      name: "Inteligência artificial",
      state: isAiWanted ? stateOf(ai) : "off",
      text:
        isAiWanted || ai === "off"
          ? SERVICE_TEXT.ai[ai]
          : "Desligada por este negócio: o robô atende pelo menu",
    },
    { name: "E-mail", state: stateOf(email), text: SERVICE_TEXT.email[email] },
    {
      name: "Banco de dados",
      state: checks.database === "ok" ? "ok" : "problem",
      text: checks.database === "ok" ? "Funcionando" : "Fora do ar",
    },
    {
      name: "Apoio da fila",
      detail: "Acelera os envios e conta os limites de uso",
      state: checks.redis === "ok" ? "ok" : "problem",
      text:
        checks.redis === "ok"
          ? "Funcionando"
          : "Fora do ar: nada se perde, mas envios podem atrasar",
    },
  ];
  return <StatusList items={items} />;
}

const stateOf = (mode: "real" | "fake" | "off"): StatusItem["state"] =>
  mode === "real" ? "ok" : "off";
