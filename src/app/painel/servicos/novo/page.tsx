import type { Metadata } from "next";
import { Suspense } from "react";
import { ServiceForm } from "@/components/catalog/service-form";
import { PanelPage, PanelPageSkeleton } from "@/components/panel/page";
import { listProfessionals } from "@/server/modules/catalog/professionals";
import { principalWith } from "../../current-principal";

export const metadata: Metadata = { title: "Novo serviço" };

export default function NewServicePage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <NewService />
    </Suspense>
  );
}

async function NewService() {
  const { tenantId, tenant } = await principalWith("catalog.manage");
  const professionals = await listProfessionals(tenantId);
  return (
    <PanelPage title="Novo serviço" back={{ href: "/painel/servicos", label: "Serviços" }}>
      <ServiceForm
        service={null}
        professionals={professionals.filter(({ active }) => active)}
        timezone={tenant.timezone}
      />
    </PanelPage>
  );
}
