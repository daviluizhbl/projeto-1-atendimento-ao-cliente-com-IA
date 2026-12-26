import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ProfessionalForm } from "@/components/catalog/professional-form";
import { ScheduleForm } from "@/components/catalog/schedule-form";
import { PanelPage, PanelPageSkeleton, Section } from "@/components/panel/page";
import { getProfessional } from "@/server/modules/catalog/professionals";
import { listServices } from "@/server/modules/catalog/services";
import { getWeeklySchedule } from "@/server/modules/scheduling/weekly-schedule";
import { loadAgendaSetup } from "../../agenda-setup";
import { principalWith } from "../../current-principal";
import { idFrom, orNotFound, type IdParams } from "../../page-params";

export const metadata: Metadata = { title: "Profissional" };

export default function ProfessionalPage({ params }: { params: IdParams }) {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <EditProfessional params={params} />
    </Suspense>
  );
}

async function EditProfessional({ params }: { params: IdParams }) {
  const principal = await principalWith("catalog.manage");
  const { tenantId, permissions } = principal;
  const id = await idFrom(params);
  const professional = await orNotFound(getProfessional(tenantId, id));
  const services = await listServices(tenantId);
  const schedule = await getWeeklySchedule(tenantId, id);
  const { setup } = await loadAgendaSetup(principal);

  return (
    <PanelPage
      title={professional.name}
      lead={
        professional.hasLogin ? (
          "Tem acesso ao painel."
        ) : (
          <>
            Sem acesso ao painel.{" "}
            {permissions.has("team.manage") && (
              <Link
                href="/painel/configuracoes/equipe"
                className="text-foreground underline underline-offset-4"
              >
                Convidar
              </Link>
            )}
          </>
        )
      }
      back={{ href: "/painel/profissionais", label: "Profissionais" }}
    >
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 lg:order-last">
          <Section title="Dados e serviços">
            <ProfessionalForm
              professional={professional}
              services={services.filter(
                ({ id: serviceId, active }) =>
                  active || professional.serviceIds.includes(serviceId),
              )}
              setup={setup}
            />
          </Section>
        </div>
        <div className="min-w-0">
          <Section
            title="Horário de trabalho"
            detail="Dias e horas em que esta pessoa atende. Fora do funcionamento do negócio ninguém marca, mesmo com turno."
          >
            <ScheduleForm professionalId={id} schedule={schedule} setup={setup} />
          </Section>
        </div>
      </div>
    </PanelPage>
  );
}
