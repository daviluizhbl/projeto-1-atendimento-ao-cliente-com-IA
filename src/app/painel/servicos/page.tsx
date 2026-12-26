import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { LinkList, LinkRow } from "@/components/panel/link-list";
import { EmptyState, PanelPage, PanelPageSkeleton, Section } from "@/components/panel/page";
import { Button } from "@/components/ui/button";
import { formatDuration, formatPrice } from "@/lib/format";
import { listProfessionals, type Professional } from "@/server/modules/catalog/professionals";
import { listServices, type Service } from "@/server/modules/catalog/services";
import { principalWith } from "../current-principal";

export const metadata: Metadata = { title: "Serviços" };

export default function ServicesPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Services />
    </Suspense>
  );
}

async function Services() {
  const { tenantId } = await principalWith("catalog.manage");
  const services = await listServices(tenantId);
  const team = (await listProfessionals(tenantId)).filter(({ active }) => active);
  const retired = services.filter(({ active }) => !active);

  return (
    <PanelPage
      title="Serviços"
      titleId="servicos"
      lead="O que dá para marcar, quanto dura e quanto custa."
      actions={
        <Button asChild>
          <Link href="/painel/servicos/novo">
            <Plus size={20} />
            Novo serviço
          </Link>
        </Button>
      }
    >
      {services.length > retired.length ? (
        <LinkList aria-labelledby="servicos">
          {services
            .filter(({ active }) => active)
            .map((service) => (
              <ServiceRow key={service.id} {...{ service, team }} />
            ))}
        </LinkList>
      ) : (
        <EmptyState
          title="Nenhum serviço em uso"
          detail="Sem serviço ninguém consegue marcar, nem o cliente nem a equipe. Comece pelo mais pedido."
        />
      )}
      {retired.length > 0 && (
        <Section title="Fora de uso" detail="Não aparecem para marcar. O histórico continua.">
          <LinkList aria-label="Serviços fora de uso" className="text-muted-foreground">
            {retired.map((service) => (
              <ServiceRow key={service.id} {...{ service, team }} />
            ))}
          </LinkList>
        </Section>
      )}
    </PanelPage>
  );
}

function ServiceRow({ service, team }: { service: Service; team: Professional[] }) {
  const { id, name, durationMinutes, priceCents, professionalIds, active } = service;
  const names = team
    .filter((professional) => professionalIds.includes(professional.id))
    .map((professional) => professional.name);
  return (
    <LinkRow
      href={`/painel/servicos/${id}`}
      title={name}
      detail={
        names.length > 0 || !active ? (
          `${formatDuration(durationMinutes)} · ${names.join(", ") || "Ninguém faz"}`
        ) : (
          <>
            {formatDuration(durationMinutes)}{" "}
            <span className="rounded-sm bg-highlight px-1.5 font-semibold text-highlight-foreground">
              Ninguém faz: não dá para marcar
            </span>
          </>
        )
      }
      aside={formatPrice(priceCents)}
    />
  );
}
