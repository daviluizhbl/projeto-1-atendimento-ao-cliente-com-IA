import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ServiceForm } from "@/components/catalog/service-form";
import { PanelPage, PanelPageSkeleton } from "@/components/panel/page";
import { listProfessionals } from "@/server/modules/catalog/professionals";
import { listServices } from "@/server/modules/catalog/services";
import { principalWith } from "../../current-principal";
import { idFrom, type IdParams } from "../../page-params";

export const metadata: Metadata = { title: "Serviço" };

export default function ServicePage({ params }: { params: IdParams }) {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <EditService params={params} />
    </Suspense>
  );
}

async function EditService({ params }: { params: IdParams }) {
  const { tenantId, tenant } = await principalWith("catalog.manage");
  const id = await idFrom(params);
  const service = (await listServices(tenantId)).find((each) => each.id === id);
  if (!service) notFound();
  const professionals = await listProfessionals(tenantId);
  return (
    <PanelPage title={service.name} back={{ href: "/painel/servicos", label: "Serviços" }}>
      <ServiceForm
        service={service}
        professionals={professionals.filter(
          ({ id: professionalId, active }) =>
            active || service.professionalIds.includes(professionalId),
        )}
        timezone={tenant.timezone}
      />
    </PanelPage>
  );
}
