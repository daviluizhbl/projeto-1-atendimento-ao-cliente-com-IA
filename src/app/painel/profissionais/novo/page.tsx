import type { Metadata } from "next";
import { Suspense } from "react";
import { ProfessionalForm } from "@/components/catalog/professional-form";
import { PanelPage, PanelPageSkeleton } from "@/components/panel/page";
import { listServices } from "@/server/modules/catalog/services";
import { principalWith } from "../../current-principal";

export const metadata: Metadata = { title: "Novo profissional" };

export default function NewProfessionalPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <NewProfessional />
    </Suspense>
  );
}

async function NewProfessional() {
  const { tenantId, tenant } = await principalWith("catalog.manage");
  const services = await listServices(tenantId);
  return (
    <PanelPage
      title="Novo profissional"
      lead="Começa atendendo no horário de funcionamento. Dá para ajustar em seguida."
      back={{ href: "/painel/profissionais", label: "Profissionais" }}
    >
      <ProfessionalForm
        professional={null}
        services={services.filter(({ active }) => active)}
        timezone={tenant.timezone}
      />
    </PanelPage>
  );
}
