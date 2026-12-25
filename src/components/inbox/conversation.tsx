"use client";

import { cn } from "cn";
import { CalendarPlus, ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import * as z from "zod/mini";
import { useAgendaActions } from "@/components/agenda/agenda-actions";
import { callApi } from "@/components/api/call-api";
import { instant } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { FailureNotice } from "@/components/form/form";
import { useAnnounce } from "@/components/panel/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
  ActorType,
  MessageStatus,
} from "@/generated/prisma/enums";
import { formatDate, formatPhone, formatTime } from "@/lib/format";
import { localDate } from "@/lib/time";
import { contactName, PriorityLabel } from "./conversation-list";
import { inboxLink, type InboxPlace } from "./inbox-place";
import { CATEGORY_LABELS, DELIVERY_LABELS, HANDOFF_LABELS, SITUATION_LABELS } from "./labels";

/** Quantas mensagens o servidor manda por vez: menos que isso é o começo da conversa. */
const PAGE = 50;
const MAX_TEXT = 4_096;

export interface ChatMessage {
  id: string;
  direction: "inbound" | "outbound";
  status: MessageStatus;
  author: { type: ActorType; member: { id: string; name: string } | null };
  text: string | null;
  createdAt: Date;
}

export interface OpenConversation {
  id: string;
  status: ConversationStatus;
  category: ConversationCategory | null;
  priority: ConversationPriority;
  customer: { id: string; name: string | null; phone: string | null };
  assignedTo: { id: string; name: string } | null;
  /** Por que o robô chamou a equipe, enquanto ninguém assumiu. */
  handoffReason: string | null;
  lastReceivedId: string | null;
  /** Até quando o WhatsApp entrega uma resposta. */
  replyUntil: Date | null;
  /** O que a IA sugere responder. */
  draft: string | null;
  messages: ChatMessage[];
}

interface ConversationProps {
  conversation: OpenConversation;
  /** Quem está vendo. */
  memberId: string;
  place: InboxPlace;
  timezone: string;
  now: Date;
}

export function Conversation({ conversation, memberId, place, timezone, now }: ConversationProps) {
  const { id, status, messages, replyUntil } = conversation;
  const isLate = replyUntil === null || replyUntil <= now;
  return (
    <article aria-labelledby="conversa" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Link
        href={inboxLink({ ...place, conversationId: undefined })}
        className="-mt-2 -ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-md pr-3 pl-1 text-muted-foreground hover:text-foreground lg:hidden"
      >
        <ChevronLeft size={20} />
        Todas as conversas
      </Link>
      <Heading {...{ conversation, memberId }} />
      <History key={id} conversationId={id} latest={messages} timezone={timezone} />
      {status === "closed" ? (
        <p className="border-t pt-4 text-muted-foreground">
          Conversa encerrada. Se o cliente escrever de novo, começa outra, com o robô.
        </p>
      ) : isLate ? (
        <p className="border-t pt-4 text-pretty">
          Faz mais de 24 horas que esta pessoa escreveu, e o WhatsApp não entrega resposta depois
          disso. Ligue para ela, ou espere uma nova mensagem.
        </p>
      ) : (
        <Reply {...{ conversation, memberId }} />
      )}
    </article>
  );
}

function Heading({ conversation, memberId }: Pick<ConversationProps, "conversation" | "memberId">) {
  const { id, status, category, priority, customer, assignedTo, handoffReason, lastReceivedId } =
    conversation;
  const { setup, open } = useAgendaActions();
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();
  const isMine = status === "human" && assignedTo?.id === memberId;
  const contact = [customer.name, customer.phone && formatPhone(customer.phone)].filter(Boolean);

  const act = (action: "take" | "release" | "close", done: string) =>
    send({
      method: "POST",
      url: `/api/conversations/${id}/${action}`,
      body: action === "take" ? undefined : { lastReceivedId },
      onDone: () => announce(done),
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
                : isMine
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
          {!isMine && (
            <PendingButton
              size="sm"
              variant={status === "waiting_human" ? "default" : "outline"}
              pending={isPending}
              pendingLabel="Assumindo…"
              onClick={() => act("take", "A conversa é sua. O robô não responde mais.")}
            >
              Assumir
            </PendingButton>
          )}
          {status !== "automated" && (
            <PendingButton
              size="sm"
              variant="outline"
              pending={isPending}
              pendingLabel="Devolvendo…"
              onClick={() => act("release", "O robô volta a responder a partir da próxima.")}
            >
              Devolver ao robô
            </PendingButton>
          )}
          <PendingButton
            size="sm"
            variant="outline"
            pending={isPending}
            pendingLabel="Encerrando…"
            onClick={() => act("close", "Conversa encerrada.")}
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
                  prefill: { customer: { id: customer.id, label: contact.join(" · ") } },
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
    </header>
  );
}

const messageSchema = z.object({
  id: z.string(),
  direction: z.enum(["inbound", "outbound"]),
  status: z.enum([
    "received",
    "draft",
    "queued",
    "sent",
    "delivered",
    "read",
    "failed",
    "discarded",
  ]),
  author: z.object({
    type: z.enum(["customer", "ai", "user", "system"]),
    member: z.nullable(z.object({ id: z.string(), name: z.string() })),
  }),
  text: z.nullable(z.string()),
  createdAt: instant,
});
const historySchema = z.object({
  conversation: z.object({ messages: z.array(messageSchema) }),
});

/** O que já se viu, com a página mais recente por cima: a situação de cada mensagem muda. */
function useHistory(conversationId: string, latest: ChatMessage[]) {
  const [seen, setSeen] = useState({ latest, all: latest });
  const [hasOlder, setHasOlder] = useState(latest.length === PAGE);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  if (seen.latest !== latest) setSeen({ latest, all: merge(seen.all, latest) });

  const loadOlder = async () => {
    const [oldest] = seen.all;
    if (!oldest || state === "loading") return;
    setState("loading");
    const { data } = await callApi({
      url: `/api/conversations/${conversationId}?before=${oldest.id}`,
      schema: historySchema,
    });
    setState(data ? "idle" : "failed");
    if (!data) return;
    const { messages } = data.conversation;
    setHasOlder(messages.length === PAGE);
    setSeen((last) => ({ ...last, all: merge(messages, last.all) }));
  };
  return { messages: seen.all, hasOlder, state, loadOlder };
}

function merge(older: ChatMessage[], newer: ChatMessage[]): ChatMessage[] {
  const byId = new Map([...older, ...newer].map((message) => [message.id, message]));
  return [...byId.values()].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1),
  );
}

interface HistoryProps {
  conversationId: string;
  latest: ChatMessage[];
  timezone: string;
}

function History({ conversationId, latest, timezone }: HistoryProps) {
  const { messages, hasOlder, state, loadOlder } = useHistory(conversationId, latest);
  const boxRef = useStickToEnd(messages);
  const days = groupByDay(messages, timezone);

  return (
    <div
      ref={boxRef}
      role="log"
      aria-label="Mensagens"
      tabIndex={0}
      className="-mx-1 min-h-48 flex-1 overflow-y-auto overscroll-contain px-1 pb-4 -outline-offset-2 max-lg:max-h-[55dvh] lg:min-h-0"
    >
      {hasOlder && (
        <div className="mb-4 flex justify-center">
          <PendingButton
            size="sm"
            variant="outline"
            pending={state === "loading"}
            pendingLabel="Buscando…"
            onClick={() => void loadOlder()}
          >
            {state === "failed" ? "Não deu. Tentar de novo" : "Ver mensagens anteriores"}
          </PendingButton>
        </div>
      )}
      {days.map(({ date, inDay }) => (
        <section key={date} aria-label={formatDate(date)}>
          <p className="my-3 text-center text-sm text-muted-foreground">{formatDate(date)}</p>
          <ol role="list" className="grid gap-2.5">
            {inDay.map((message) => (
              <Bubble key={message.id} message={message} timezone={timezone} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function groupByDay(messages: ChatMessage[], timezone: string) {
  const days: { date: string; inDay: ChatMessage[] }[] = [];
  for (const message of messages) {
    const date = localDate(message.createdAt, timezone);
    if (days.at(-1)?.date !== date) days.push({ date, inDay: [] });
    days.at(-1)?.inDay.push(message);
  }
  return days;
}

/** Quanto se pode ter subido e ainda contar como "no fim da conversa". */
const NEAR_END_PX = 80;

/** Fica no fim quando chega mensagem, salvo se a pessoa subiu para ler. */
function useStickToEnd(messages: ChatMessage[]) {
  const ref = useRef<HTMLDivElement>(null);
  const before = useRef({ height: 0, lastId: "" });
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const { height, lastId } = before.current;
    const newLastId = messages.at(-1)?.id ?? "";
    const wasAtEnd = height - box.scrollTop - box.clientHeight < NEAR_END_PX;
    if (lastId === "" || (newLastId !== lastId && wasAtEnd)) box.scrollTop = box.scrollHeight;
    // Vieram as anteriores: o que a pessoa lia continua no mesmo lugar.
    else if (newLastId === lastId) box.scrollTop += box.scrollHeight - height;
    before.current = { height: box.scrollHeight, lastId: newLastId };
  }, [messages]);
  return ref;
}

function Bubble({ message, timezone }: { message: ChatMessage; timezone: string }) {
  const { direction, author, text, createdAt, status } = message;
  const isOurs = direction === "outbound";
  const delivery = DELIVERY_LABELS[status];
  return (
    <li className={cn("flex", isOurs && "justify-end")}>
      <div
        className={cn(
          "max-w-[85%] rounded-lg px-3 py-2 sm:max-w-[75%]",
          isOurs ? "bg-booked" : "bg-muted",
        )}
      >
        <p className="sr-only">{authorName(author)}:</p>
        <p className="wrap-anywhere whitespace-pre-wrap">{text ?? <em>Mensagem sem texto</em>}</p>
        <p className="mt-0.5 text-right text-sm text-muted-foreground tabular-nums">
          {isOurs && <span aria-hidden>{authorName(author)} · </span>}
          <time dateTime={createdAt.toISOString()}>{formatTime(createdAt, timezone)}</time>
          {isOurs && delivery && (
            <span className={cn(status === "failed" && "font-semibold text-destructive")}>
              {" "}
              · {delivery}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

function authorName({ type, member }: ChatMessage["author"]): string {
  if (type === "customer") return "Cliente";
  if (type === "ai") return member ? `Robô, com aval de ${member.name}` : "Robô";
  return member?.name ?? "Robô";
}

function Reply({ conversation, memberId }: Pick<ConversationProps, "conversation" | "memberId">) {
  const { id, status, assignedTo, draft } = conversation;
  const announce = useAnnounce();
  const { send, isPending, problem, refuse } = useRequest();
  // Nulo: ninguém mexeu, e o campo segue a sugestão da IA.
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? draft ?? "";
  const isDraft = draft !== null && typed === null;
  const isMine = status === "human" && assignedTo?.id === memberId;

  const submit = () => {
    if (text.trim() === "") return refuse({ text: "Escreva a mensagem." });
    send({
      method: "POST",
      url: `/api/conversations/${id}/messages`,
      body: { text },
      onDone: () => {
        setTyped(null);
        announce("Mensagem enviada.");
      },
    });
  };

  const hint = isDraft
    ? "Sugestão da IA. Confira e edite antes de enviar: nada saiu ainda."
    : !isMine
      ? "Ao enviar, você assume a conversa e o robô para de responder."
      : null;
  const error = problem?.failure.fields.text ?? problem?.failure.message;

  return (
    <form
      noValidate
      method="post"
      className="grid gap-2 border-t pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor="resposta" className="font-semibold">
        Sua resposta
      </label>
      {hint && (
        <p id="resposta-dica" className="text-sm text-pretty text-muted-foreground">
          {hint}
        </p>
      )}
      <div className="grid items-start gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Textarea
          id="resposta"
          value={text}
          maxLength={MAX_TEXT}
          aria-describedby={hint ? "resposta-dica" : undefined}
          aria-invalid={Boolean(problem?.failure.fields.text)}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit();
          }}
          className="max-h-[30dvh] min-h-26"
        />
        <div className="flex gap-2 sm:grid">
          <PendingButton type="submit" pending={isPending} pendingLabel="Enviando…">
            Enviar
          </PendingButton>
          {isDraft && (
            <Button variant="outline" onClick={() => setTyped("")}>
              Escrever do zero
            </Button>
          )}
        </div>
      </div>
      {problem && (
        <p key={problem.attempt} role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
