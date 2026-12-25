import type { Metadata, Route } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { LinkList, LinkRow } from "@/components/panel/link-list";
import { EmptyState, PanelPage, PanelPageSkeleton } from "@/components/panel/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPhone } from "@/lib/format";
import { searchCustomers } from "@/server/modules/customers/directory";
import { principalWith } from "../current-principal";
import type { SearchParams } from "../page-params";

export const metadata: Metadata = { title: "Clientes" };

export default function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Customers searchParams={searchParams} />
    </Suspense>
  );
}

const listQuery = z.object({
  busca: z.string().trim().max(120).catch(""),
  pagina: z.coerce.number().int().min(1).max(1_000).catch(1),
});

const placeOf = (search: string, page: number): Route =>
  `/painel/clientes?${new URLSearchParams({
    ...(search && { busca: search }),
    ...(page > 1 && { pagina: String(page) }),
  }).toString()}` as Route;

async function Customers({ searchParams }: { searchParams: SearchParams }) {
  const { tenantId } = await principalWith("customers.manage");
  const { busca: search, pagina: page } = listQuery.parse(await searchParams);
  const { customers, hasMore } = await searchCustomers(tenantId, { search, page });

  return (
    <PanelPage title="Clientes" titleId="clientes">
      <Form action="/painel/clientes" className="flex max-w-xl items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-1.5">
          <Label htmlFor="busca">Nome ou telefone</Label>
          <Input
            key={search}
            id="busca"
            name="busca"
            type="search"
            maxLength={120}
            defaultValue={search}
            enterKeyHint="search"
          />
        </div>
        <Button type="submit">Procurar</Button>
      </Form>
      <div className="mt-5">
        {customers.length > 0 ? (
          <LinkList aria-labelledby="clientes">
            {customers.map(({ id, name, phone, wantsNotices }) => (
              <LinkRow
                key={id}
                href={`/painel/clientes/${id}`}
                title={name ?? "Cliente sem nome"}
                detail={phone ? formatPhone(phone) : "Sem telefone"}
                aside={!wantsNotices && <span className="text-sm">Não quer avisos</span>}
              />
            ))}
          </LinkList>
        ) : (
          <NobodyFound search={search} />
        )}
      </div>
      {(page > 1 || hasMore) && (
        <nav aria-label="Páginas" className="mt-4 flex gap-2">
          {page > 1 && (
            <Button asChild variant="outline" size="sm">
              <Link href={placeOf(search, page - 1)}>Página anterior</Link>
            </Button>
          )}
          {hasMore && (
            <Button asChild variant="outline" size="sm">
              <Link href={placeOf(search, page + 1)}>Próxima página</Link>
            </Button>
          )}
        </nav>
      )}
    </PanelPage>
  );
}

const NobodyFound = ({ search }: { search: string }) =>
  search ? (
    <EmptyState
      title={`Ninguém encontrado com “${search}”`}
      detail="Tente só uma parte do nome, ou os últimos números do telefone."
    >
      <Button asChild variant="outline">
        <Link href="/painel/clientes">Ver todos</Link>
      </Button>
    </EmptyState>
  ) : (
    <EmptyState
      title="Nenhum cliente ainda"
      detail="Quem marca pelo WhatsApp, pela página pública ou com a equipe aparece aqui sozinho."
    />
  );
