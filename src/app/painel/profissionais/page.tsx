import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { LinkList, LinkRow } from "@/components/panel/link-list";
import { EmptyState, PanelPage, PanelPageSkeleton, Section } from "@/components/panel/page";
import { Button } from "@/components/ui/button";
import { listProfessionals, type Professional } from "@/server/modules/catalog/professionals";
import { listServices, type Service } from "@/server/modules/catalog/services";
import { principalWith } from "../current-principal";

export const metadata: Metadata = { title: "Profissionais" };

export default function ProfessionalsPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Professionals />
    </Suspense>
  );
}

async function Professionals() {
  const { tenantId } = await principalWith("catalog.manage");
  const professionals = await listProfessionals(tenantId);
  const services = (await listServices(tenantId)).filter(({ active }) => active);
  const retired = professionals.filter(({ active }) => !active);

  return (
    <PanelPage
      title="Profissionais"
      titleId="profissionais"
      lead="Quem atende, o que faz e em que dias e horas."
      actions={
        <Button asChild>
          <Link href="/painel/profissionais/novo">
            <Plus size={20} />
            Novo profissional
          </Link>
        </Button>
      }
    >
      {professionals.length > retired.length ? (
        <LinkList aria-labelledby="profissionais">
          {professionals
            .filter(({ active }) => active)
            .map((professional) => (
              <ProfessionalRow key={professional.id} {...{ professional, services }} />
            ))}
        </LinkList>
      ) : (
        <EmptyState
          title="Ninguém atende ainda"
          detail="A agenda é de quem atende. Cadastre a primeira pessoa e diga o que ela faz."
        />
      )}
      {retired.length > 0 && (
        <Section title="Fora de uso" detail="Não recebem horários novos. O histórico continua.">
          <LinkList aria-label="Profissionais fora de uso" className="text-muted-foreground">
            {retired.map((professional) => (
              <ProfessionalRow key={professional.id} {...{ professional, services }} />
            ))}
          </LinkList>
        </Section>
      )}
    </PanelPage>
  );
}

interface ProfessionalRowProps {
  professional: Professional;
  services: Service[];
}

function ProfessionalRow({ professional, services }: ProfessionalRowProps) {
  const { id, name, serviceIds, active } = professional;
  const names = services
    .filter((service) => serviceIds.includes(service.id))
    .map((service) => service.name);
  return (
    <LinkRow
      href={`/painel/profissionais/${id}`}
      title={name}
      detail={
        names.join(", ") ||
        (active ? (
          <span className="rounded-sm bg-highlight px-1.5 font-semibold text-highlight-foreground">
            Sem serviço: ninguém marca com esta pessoa
          </span>
        ) : (
          "Nenhum serviço"
        ))
      }
    />
  );
}
