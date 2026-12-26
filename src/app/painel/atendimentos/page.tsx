import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { cn } from "cn";
import { AgendaActions } from "@/components/agenda/agenda-actions";
import { RefreshEvery } from "@/components/api/refresh-every";
import { Conversation } from "@/components/inbox/conversation";
import { ConversationList, type ConversationItem } from "@/components/inbox/conversation-list";
import { InboxFilters } from "@/components/inbox/inbox-filters";
import { inboxLink, type InboxPlace } from "@/components/inbox/inbox-place";
import { SITUATION_LABELS, SITUATION_SLUGS } from "@/components/inbox/labels";
import { EmptyState, PanelPage } from "@/components/panel/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
} from "@/generated/prisma/enums";
import { localDate } from "@/lib/time";
import type { Principal } from "@/server/modules/auth/principal";
import { listConversations, readConversation } from "@/server/modules/conversations/inbox";
import { loadAgendaSetup } from "../agenda-setup";
import { principalWith } from "../current-principal";
import { orNotFound, type SearchParams } from "../page-params";

export const metadata: Metadata = { title: "Atendimentos" };

const MAX_PAGES = 20;

const placeQuery = z.object({
  situacao: z.string().optional().catch(undefined),
  categoria: z.enum(ConversationCategory).optional().catch(undefined),
  prioridade: z.enum(ConversationPriority).optional().catch(undefined),
  paginas: z.coerce.number().int().min(1).max(MAX_PAGES).catch(1),
  conversa: z.uuid().optional(),
});

export default function InboxPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<InboxSkeleton />}>
      <Inbox searchParams={searchParams} />
    </Suspense>
  );
}

/** Lista e conversa lado a lado; no celular, uma de cada vez. */
async function Inbox({ searchParams }: { searchParams: SearchParams }) {
  const principal = await principalWith("inbox.manage");
  const place = readPlace(await searchParams);
  const { conversationId } = place;
  const now = new Date();

  return (
    <PanelPage title="Atendimentos" className={cn(conversationId && "max-lg:[&_h1]:sr-only")}>
      <RefreshEvery seconds={conversationId ? 5 : 10} />
      <div className={cn(PANES, "lg:h-[calc(100dvh-var(--above)-7.25rem)]")}>
        <div className={cn("min-h-0 min-w-0 flex-col lg:flex", conversationId && "max-lg:hidden")}>
          <InboxFilters place={place} />
          <Conversations {...{ principal, place, now }} />
        </div>
        {conversationId ? (
          <OpenConversation {...{ principal, place, conversationId, now }} />
        ) : (
          <p className="self-start border-y py-8 text-muted-foreground max-lg:hidden">
            Escolha uma conversa na lista para ler e responder.
          </p>
        )}
      </div>
    </PanelPage>
  );
}

const PANES = "gap-x-8 lg:grid lg:min-h-[32rem] lg:grid-cols-[21rem_minmax(0,1fr)]";

function readPlace(query: Awaited<SearchParams>): InboxPlace {
  const { data } = placeQuery.safeParse(query);
  if (!data) notFound();
  const { situacao, categoria, prioridade, paginas, conversa } = data;
  return {
    status: Object.values(ConversationStatus).find((each) => SITUATION_SLUGS[each] === situacao),
    category: categoria,
    priority: prioridade,
    pages: paginas,
    conversationId: conversa,
  };
}

interface InboxProps {
  principal: Principal;
  place: InboxPlace;
  now: Date;
}

async function Conversations({ principal, place, now }: InboxProps) {
  const { tenantId, tenant } = principal;
  const { status, pages = 1 } = place;
  const listed = await listPages(tenantId, place);
  // Sem filtro de situação, quem espera pela equipe vem antes, na ordem em que convém atender.
  const urgent = status ? null : await listPages(tenantId, { ...place, status: "waiting_human" });
  const isWaiting = (each: ConversationItem) => each.status === "waiting_human";
  const waiting = urgent?.conversations ?? listed.conversations.filter(isWaiting);
  const others = listed.conversations.filter((each) => !isWaiting(each));
  const hasMore = listed.hasMore || urgent?.hasMore;
  const shared = { place, timezone: tenant.timezone, now };

  return (
    <div className="mt-5 grid min-h-0 flex-1 content-start gap-6 overscroll-contain lg:overflow-y-auto">
      {waiting.length > 0 && (
        <ConversationList
          isWaiting
          title={SITUATION_LABELS.waiting_human}
          titleId="esperando"
          conversations={waiting}
          {...shared}
        />
      )}
      {others.length > 0 && (
        <ConversationList
          title={status ? SITUATION_LABELS[status] : "Em andamento"}
          titleId="outras"
          conversations={others}
          {...shared}
        />
      )}
      {waiting.length + others.length === 0 && <EmptyInbox place={place} />}
      {hasMore && pages < MAX_PAGES && (
        <Button asChild variant="outline" className="justify-self-center">
          <Link href={inboxLink({ ...place, pages: pages + 1 })} scroll={false}>
            Ver mais conversas
          </Link>
        </Button>
      )}
    </div>
  );
}

const PAGE = 50;

/** As páginas abertas, desde a primeira: a lista muda enquanto se olha para ela. */
async function listPages(tenantId: string, { status, category, priority, pages = 1 }: InboxPlace) {
  const filters = { status, category, priority };
  const conversations = await listConversations(tenantId, filters);
  let hasMore = conversations.length === PAGE;
  for (let page = 1; page < pages && hasMore; page += 1) {
    const after = conversations.at(-1)?.id;
    const next = await listConversations(tenantId, { ...filters, after });
    conversations.push(...next);
    hasMore = next.length === PAGE;
  }
  return { conversations, hasMore };
}

function EmptyInbox({ place: { status, category, priority } }: { place: InboxPlace }) {
  if (category || priority) {
    return (
      <EmptyState title="Nenhuma conversa com estes filtros">
        <Button asChild variant="outline">
          <Link href="/painel/atendimentos">Ver todas as abertas</Link>
        </Button>
      </EmptyState>
    );
  }
  if (status === "waiting_human") {
    return (
      <EmptyState
        title="Ninguém esperando"
        detail="Quando o robô precisar de uma pessoa, a conversa aparece aqui, e o aviso amarelo acende em todas as telas."
      />
    );
  }
  return (
    <EmptyState
      title={status === "closed" ? "Nenhuma conversa encerrada" : "Nenhuma conversa aberta"}
      detail="As conversas começam quando um cliente escreve para o WhatsApp do negócio."
    />
  );
}

async function OpenConversation({
  principal,
  place,
  conversationId,
  now,
}: InboxProps & { conversationId: string }) {
  const { tenantId, membershipId, tenant } = principal;
  const conversation = await orNotFound(readConversation(tenantId, conversationId));
  const { setup } = await loadAgendaSetup(principal, localDate(now, tenant.timezone));
  return (
    <AgendaActions setup={setup}>
      <Conversation
        key={conversation.id}
        conversation={conversation}
        memberId={membershipId}
        place={place}
        timezone={tenant.timezone}
        now={now}
      />
    </AgendaActions>
  );
}

function InboxSkeleton() {
  return (
    <PanelPage title="Atendimentos">
      <p className="sr-only">Carregando as conversas…</p>
      <div className={PANES}>
        <div className="grid content-start gap-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <div className="mt-4 divide-y border-y">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="grid gap-2 px-2 py-3">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-56 max-w-full" />
                <Skeleton className="h-3 w-28" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </PanelPage>
  );
}
