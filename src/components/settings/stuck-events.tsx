"use client";

import Link from "next/link";
import { useRequest } from "@/components/api/use-request";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FailureNotice } from "@/components/form/form";
import { inboxLink } from "@/components/inbox/inbox-place";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useDialog } from "@/components/use-dialog";
import { formatDayAndTime } from "@/lib/format";

interface StuckEvent {
  id: string;
  type: string;
  errorCode: string | null;
  createdAt: Date;
  customer: { id: string; name: string | null } | null;
  conversationId: string | null;
  startsAt: Date | null;
  change: "booked" | "rescheduled" | "cancelled" | null;
}

/** Quem não soube do cancelamento faz a viagem à toa: a lista precisa dizer qual aviso era. */
const CHANGE_LABELS = {
  booked: "Aviso de horário marcado",
  rescheduled: "Aviso de horário remarcado",
  cancelled: "Aviso de horário cancelado",
};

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

const labelOf = ({ type, change }: StuckEvent): string =>
  change ? CHANGE_LABELS[change] : (TYPE_LABELS[type] ?? type);

/**
 * Só o que a equipe pode resolver. As chaves são as de `messaging/whatsapp/error-codes.ts` e a de
 * `messaging/daily-limit.ts`.
 */
const REASONS: Record<string, string> = {
  meta_131026: "O WhatsApp não entrega neste número. Confira o telefone no cadastro.",
  meta_130403: "O negócio bloqueou esta pessoa no WhatsApp. Desbloqueie para voltar a enviar.",
  meta_131047: "Passaram mais de 24 horas da última mensagem do cliente.",
  daily_message_limit:
    "As mensagens pagas do dia acabaram. Aumente o limite, em WhatsApp e lembretes, ou tente amanhã.",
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
      <ul role="list" aria-label="Envios que não chegaram" className="divide-y border-y">
        {events.map((event) => (
          <li key={event.id} className="grid gap-2 py-3">
            <Description event={event} timezone={timezone} />
            <StuckActions ids={[event.id]} about={labelOf(event)} retryLabel="Tentar de novo" />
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
  const { errorCode, createdAt, customer, conversationId, startsAt } = event;
  const reason = errorCode && REASONS[errorCode];
  return (
    <div>
      <p className="font-semibold">{labelOf(event)}</p>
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
      {reason && <p>{reason}</p>}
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
  const retrying = useRequest();
  const dismissing = useDialog<object>();
  const retry = () =>
    retrying.send({
      method: "POST",
      url: "/api/stuck-events",
      body: { action: "retry", ids },
      onDone: () =>
        announce("De volta à fila. Se ainda fizer sentido, sai; se falhar, volta para cá."),
    });
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <PendingButton
          variant="outline"
          size="sm"
          {...retrying.progressOf()}
          pendingLabel="Enviando…"
          aria-label={`${retryLabel}: ${about}`}
          onClick={retry}
        >
          {retryLabel}
        </PendingButton>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Deixar para lá: ${about}`}
          onClick={() => dismissing.open({})}
        >
          Deixar para lá
        </Button>
      </div>
      <FailureNotice problem={retrying.problem} className="mt-2" />
      {dismissing.current && <DismissDialog {...{ ids, about }} onClose={dismissing.close} />}
    </div>
  );
}

interface DismissDialogProps {
  ids: string[];
  about: string;
  onClose: () => void;
}

function DismissDialog({ ids, about, onClose }: DismissDialogProps) {
  const announce = useAnnounce();
  const request = useRequest();
  const dismiss = () =>
    request.send({
      method: "POST",
      url: "/api/stuck-events",
      body: { action: "dismiss", ids },
      onDone: () => {
        announce("Fora da lista. Nada foi enviado.");
        onClose();
      },
    });
  return (
    <ConfirmDialog
      title="Deixar para lá?"
      detail={`${about}: nada será enviado, e não volta para esta lista.`}
      confirmLabel="Deixar para lá"
      pendingLabel="Tirando…"
      request={request}
      onConfirm={dismiss}
      onClose={onClose}
    />
  );
}
