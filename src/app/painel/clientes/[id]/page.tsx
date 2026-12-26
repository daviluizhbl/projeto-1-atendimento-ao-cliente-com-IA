import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AgendaActions } from "@/components/agenda/agenda-actions";
import { RefreshEvery } from "@/components/api/refresh-every";
import { inboxLink } from "@/components/inbox/inbox-place";
import { CustomerData } from "@/components/customers/customer-data";
import { CustomerForm } from "@/components/customers/customer-form";
import { CustomerNotices } from "@/components/customers/customer-notices";
import { BookForCustomer, CustomerVisits } from "@/components/customers/customer-visits";
import { PanelPage, PanelPageSkeleton, Section } from "@/components/panel/page";
import { Button } from "@/components/ui/button";
import { formatContact, formatDate } from "@/lib/format";
import { localDate } from "@/lib/time";
import { getCustomer } from "@/server/modules/customers/directory";
import { loadAgendaSetup } from "../../agenda-setup";
import { principalWith } from "../../current-principal";
import { idFrom, orNotFound, type IdParams } from "../../page-params";

export const metadata: Metadata = { title: "Cliente" };

export default function CustomerPage({ params }: { params: IdParams }) {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Customer params={params} />
    </Suspense>
  );
}

async function Customer({ params }: { params: IdParams }) {
  const principal = await principalWith("customers.manage");
  const { tenantId, tenant, permissions } = principal;
  const { timezone } = tenant;
  const customer = await orNotFound(getCustomer(tenantId, await idFrom(params)));
  const { id, name, phone, createdAt, appointments, conversationId } = customer;
  const today = localDate(new Date(), timezone);
  const { setup } = await loadAgendaSetup(principal, today);

  return (
    <AgendaActions setup={setup}>
      <RefreshEvery seconds={30} />
      <PanelPage
        title={name ?? "Cliente sem nome"}
        lead={`No cadastro desde ${formatDate(localDate(createdAt, timezone), "short")}.`}
        back={{ href: "/painel/clientes", label: "Clientes" }}
        actions={
          <>
            {conversationId && permissions.has("inbox.manage") && (
              <Button asChild variant="outline">
                <Link href={inboxLink({ conversationId })}>Ver conversa</Link>
              </Button>
            )}
            <BookForCustomer customer={{ id, label: formatContact(customer) }} />
          </>
        }
      >
        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0">
            <Section title="Horários" detail="Os 30 mais recentes, do futuro para o passado.">
              <CustomerVisits appointments={appointments} timezone={timezone} />
            </Section>
          </div>
          <div className="min-w-0">
            <Section title="Dados">
              <CustomerForm customer={{ id, name, phone }} />
            </Section>
            <Section title="Avisos pelo WhatsApp">
              <CustomerNotices
                id={id}
                wantsNotices={customer.wantsNotices}
                canBeReached={customer.canBeReached}
              />
            </Section>
            {permissions.has("privacy.manage") && (
              <Section
                title="Privacidade"
                detail="Para quando a pessoa pedir uma cópia do que você guarda sobre ela, ou pedir para apagar."
              >
                <CustomerData id={id} />
              </Section>
            )}
          </div>
        </div>
      </PanelPage>
    </AgendaActions>
  );
}
