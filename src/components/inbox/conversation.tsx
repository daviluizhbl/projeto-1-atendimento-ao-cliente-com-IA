"use client";

import { CalendarPlus, ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAgendaActions } from "@/components/agenda/agenda-actions";
import { useRequest } from "@/components/api/use-request";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FailureNotice } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useDialog } from "@/components/use-dialog";
import { useLostFocus } from "@/components/use-lost-focus";
import { formatContact, formatPhone } from "@/lib/format";
import { contactName, PriorityLabel } from "./conversation-list";
import { History } from "./history";
import { inboxLink, type InboxPlace } from "./inbox-place";
import { CATEGORY_LABELS, HANDOFF_LABELS, SITUATION_LABELS } from "./labels";
import { isMine, type OpenConversation, type Reading } from "./open-conversation";
import { Reply, UnsentReply } from "./reply";

interface ConversationProps {
  conversation: OpenConversation;
  memberId: string;
  place: InboxPlace;
  timezone: string;
  now: Date;
}

export function Conversation({ conversation, memberId, place, timezone, now }: ConversationProps) {
  const { id, status, messages, lastReceivedId, replyUntil } = conversation;
  const [isAtEnd, setIsAtEnd] = useState(true);
  const [seenId, setSeenId] = useState(lastReceivedId);
  if (isAtEnd && seenId !== lastReceivedId) setSeenId(lastReceivedId);

  const reading: Reading = { conversation, memberId, seenId };
  const isLate = replyUntil === null || replyUntil <= now;
  const canReply = status !== "closed" && !isLate;

  // Quem encerra pode ser um colega: o campo some no meio da frase, e a pessoa precisa saber.
  const article = useRef<HTMLElement>(null);
  const region = useLostFocus(() => article.current);
  useAnnounceClosing(status);

  return (
    <article
      ref={article}
      {...region}
      tabIndex={-1}
      aria-labelledby="conversa"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <Link
        href={inboxLink({ ...place, conversationId: undefined })}
        className="-mt-2 -ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-md pr-3 pl-1 text-muted-foreground hover:text-foreground lg:hidden"
      >
        <ChevronLeft size={20} />
        Todas as conversas
      </Link>
      <Heading {...reading} />
      <History
        conversationId={id}
        latest={messages}
        timezone={timezone}
        hasUnseen={seenId !== lastReceivedId}
        isAtEnd={isAtEnd}
        onMove={setIsAtEnd}
      />
      {canReply ? (
        <Reply {...reading} />
      ) : (
        <div className="border-t pt-4">
          {status === "closed" ? (
            <p className="text-muted-foreground">
              Conversa encerrada. Se o cliente escrever de novo, começa outra, com o robô.
            </p>
          ) : (
            <p className="text-pretty">
              Faz mais de 24 horas que esta pessoa escreveu, e o WhatsApp não entrega resposta
              depois disso. Ligue para ela, ou espere uma nova mensagem.
            </p>
          )}
          <UnsentReply {...reading} />
        </div>
      )}
    </article>
  );
}

function useAnnounceClosing(status: OpenConversation["status"]): void {
  const announce = useAnnounce();
  const last = useRef(status);
  useEffect(() => {
    if (status === "closed" && last.current !== "closed") announce("Conversa encerrada.");
    last.current = status;
  }, [status, announce]);
}

function Heading(reading: Reading) {
  const { conversation, seenId } = reading;
  const { id, status, category, priority, customer, assignedTo, handoffReason } = conversation;
  const { setup, open } = useAgendaActions();
  const announce = useAnnounce();
  const { send, progressOf, problem } = useRequest();
  const closing = useDialog<object>();
  const mine = isMine(reading);

  const act = (action: "take" | "release" | "close", onDone: () => void) =>
    send({
      action,
      method: "POST",
      url: `/api/conversations/${id}/${action}`,
      body: action === "take" ? undefined : { lastReceivedId: seenId },
      failureNotice: `A conversa com ${contactName(customer)} continua como estava.`,
      onDone,
      onFailure: () => {
        // O que impediu, como uma mensagem que acabou de chegar, está atrás do diálogo.
        closing.close();
        return false;
      },
    });

  return (
    <header className="grid gap-3 border-b pb-4">
      <div>
        <h2 id="conversa" className="text-xl font-bold wrap-anywhere">
          <Link
            href={`/painel/clientes/${customer.id}`}
            className="underline-offset-4 hover:underline"
          >
            {contactName(customer)}
          </Link>
        </h2>
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-muted-foreground">
          {customer.name && customer.phone && (
            <a href={`tel:${customer.phone}`} className="underline underline-offset-4">
              {formatPhone(customer.phone)}
            </a>
          )}
          {status !== "waiting_human" && (
            <span>
              {status !== "human" || !assignedTo
                ? SITUATION_LABELS[status]
                : mine
                  ? "Com você"
                  : `Com ${assignedTo.name}`}
            </span>
          )}
          {category && <span>{CATEGORY_LABELS[category]}</span>}
          <PriorityLabel priority={priority} />
        </p>
      </div>
      {status === "waiting_human" && (
        <p className="rounded-md bg-highlight px-3 py-2.5 text-pretty text-highlight-foreground">
          <strong>Esperando a equipe.</strong>{" "}
          {(handoffReason && HANDOFF_LABELS[handoffReason]) ?? "Ninguém está cuidando dela agora."}
        </p>
      )}
      {status !== "closed" && (
        <div className="flex flex-wrap gap-2">
          {!mine && (
            <PendingButton
              size="sm"
              variant={status === "waiting_human" ? "default" : "outline"}
              {...progressOf("take")}
              pendingLabel="Assumindo…"
              onClick={() =>
                act("take", () => announce("A conversa é sua. O robô não responde mais."))
              }
            >
              Assumir
            </PendingButton>
          )}
          {status !== "automated" && (
            <PendingButton
              size="sm"
              variant="outline"
              {...progressOf("release")}
              pendingLabel="Devolvendo…"
              onClick={() =>
                act("release", () => announce("O robô volta a responder a partir da próxima."))
              }
            >
              Devolver ao robô
            </PendingButton>
          )}
          <PendingButton
            size="sm"
            variant="outline"
            {...progressOf("close")}
            pendingLabel="Encerrando…"
            onClick={() => closing.open({})}
          >
            Encerrar
          </PendingButton>
          {setup.professionals.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                open({
                  kind: "booking",
                  prefill: { customer: { id: customer.id, label: formatContact(customer) } },
                })
              }
            >
              <CalendarPlus size={18} />
              Marcar horário
            </Button>
          )}
        </div>
      )}
      <FailureNotice problem={problem} />
      {closing.current && (
        <ConfirmDialog
          title="Encerrar a conversa?"
          detail="Se o cliente escrever de novo, começa outra, com o robô."
          confirmLabel="Encerrar"
          pendingLabel="Encerrando…"
          request={{ problem: null, progressOf: () => progressOf("close") }}
          onConfirm={() => act("close", closing.close)}
          onClose={closing.close}
        />
      )}
    </header>
  );
}
