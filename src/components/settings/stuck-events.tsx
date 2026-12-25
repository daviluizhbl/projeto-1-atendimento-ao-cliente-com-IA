"use client";

import Link from "next/link";
import { useRequest } from "@/components/api/use-request";
import { FailureNotice } from "@/components/form/form";
import { inboxLink } from "@/components/inbox/inbox-place";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { formatDayAndTime } from "@/lib/format";

interface StuckEvent {
  id: string;
  type: string;
  errorCode: string | null;
  createdAt: Date;
  customer: { id: string; name: string | null } | null;
  conversationId: string | null;
  startsAt: Date | null;
}

/** As chaves são as de `outbox/events.ts`. */
const TYPE_LABELS: Record<string, string> = {
  "reminder.due": "Lembrete",
  "appointment.changed": "Aviso de mudança no horário",
  "waitlist.offered": "Oferta da lista de espera",
  "waitlist.offer_expired": "Fim do prazo de uma oferta",
  "waitlist.returned": "Busca de vaga para quem espera",
  "waitlist.entry_expired": "Saída da lista de espera",
  "agenda.released": "Oferta do horário que abriu",
  "conversation.received": "Resposta do robô",
  "message.queued": "Mensagem da conversa",
  "delivery.failed": "Registro de uma falha de entrega",
};

interface StuckEventsProps {
  events: StuckEvent[];
  /** Conta também os que não couberam na lista. */
  total: number;
  timezone: string;
}

export function StuckEvents({ events, total, timezone }: StuckEventsProps) {
  if (events.length === 0) {
    return <p className="border-y py-4 text-muted-foreground">Nenhum. Está tudo em dia.</p>;
  }
  return (
    <div className="grid gap-4">
      {events.length > 1 && (
        <StuckActions
          ids={events.map(({ id }) => id)}
          about={`${events.length} envios`}
          retryLabel="Tentar todos de novo"
        />
      )}
      <ul role="list" aria-label="Envios que não saíram" className="divide-y border-y">
        {events.map((event) => (
          <li key={event.id} className="grid gap-2 py-3">
            <Description event={event} timezone={timezone} />
            <StuckActions
              ids={[event.id]}
              about={TYPE_LABELS[event.type] ?? event.type}
              retryLabel="Tentar de novo"
            />
          </li>
        ))}
      </ul>
      {total > events.length && (
        <p className="text-muted-foreground">
          Mostrando os {events.length} mais antigos de {total}.
        </p>
      )}
    </div>
  );
}

function Description({ event, timezone }: { event: StuckEvent; timezone: string }) {
  const { type, errorCode, createdAt, customer, conversationId, startsAt } = event;
  return (
    <div>
      <p className="font-semibold">{TYPE_LABELS[type] ?? type}</p>
      <p className="wrap-anywhere">
        {customer && (
          <Link
            href={
              conversationId ? inboxLink({ conversationId }) : `/painel/clientes/${customer.id}`
            }
            className="underline underline-offset-4"
          >
            {customer.name ?? "Cliente sem nome"}
          </Link>
        )}
        {customer && startsAt && " · "}
        {startsAt && `horário de ${formatDayAndTime(startsAt, timezone)}`}
      </p>
      <p className="text-sm text-muted-foreground">
        Desde {formatDayAndTime(createdAt, timezone)}
        {errorCode && ` · código ${errorCode}`}
      </p>
    </div>
  );
}

interface StuckActionsProps {
  ids: string[];
  /** Para o leitor de tela distinguir os botões de cada linha. */
  about: string;
  retryLabel: string;
}

function StuckActions({ ids, about, retryLabel }: StuckActionsProps) {
  const announce = useAnnounce();
  const { send, progressOf, problem } = useRequest();
  const act = (action: "retry" | "dismiss", done: string) =>
    send({
      action,
      method: "POST",
      url: "/api/stuck-events",
      body: { action, ids },
      onDone: () => announce(done),
    });
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <PendingButton
          variant="outline"
          size="sm"
          {...progressOf("retry")}
          pendingLabel="Enviando…"
          aria-label={`${retryLabel}: ${about}`}
          onClick={() =>
            act("retry", "De volta à fila. Se ainda fizer sentido, sai; se falhar, volta para cá.")
          }
        >
          {retryLabel}
        </PendingButton>
        <PendingButton
          variant="ghost"
          size="sm"
          {...progressOf("dismiss")}
          pendingLabel="Tirando…"
          aria-label={`Deixar para lá: ${about}`}
          onClick={() => act("dismiss", "Fora da lista. Nada foi enviado.")}
        >
          Deixar para lá
        </PendingButton>
      </div>
      <FailureNotice problem={problem} className="mt-2" />
    </div>
  );
}
