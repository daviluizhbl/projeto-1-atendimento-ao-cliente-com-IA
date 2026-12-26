"use client";

import { cn } from "cn";
import { ArrowDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import * as z from "zod/mini";
import { callApi } from "@/components/api/call-api";
import { instant } from "@/components/api/schemas";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useLostFocus } from "@/components/use-lost-focus";
import { formatDate, formatTime } from "@/lib/format";
import { localDate } from "@/lib/time";
import { DELIVERY_LABELS } from "./labels";
import type { ChatMessage } from "./open-conversation";

/** Quantas mensagens o servidor manda por vez: menos que isso é o começo da conversa. */
const PAGE = 50;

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
  /** Chegou mensagem enquanto a pessoa lia mais acima. */
  hasUnseen: boolean;
  isAtEnd: boolean;
  onMove: (isAtEnd: boolean) => void;
}

export function History({
  conversationId,
  latest,
  timezone,
  hasUnseen,
  isAtEnd,
  onMove,
}: HistoryProps) {
  const { messages, hasOlder, state, loadOlder } = useHistory(conversationId, latest);
  const boxRef = useStickToEnd(messages, isAtEnd);
  // Os botões daqui somem depois de usados.
  const region = useLostFocus(() => boxRef.current);
  const days = groupByDay(messages, timezone);

  return (
    <div
      ref={boxRef}
      {...region}
      role="log"
      aria-label="Mensagens"
      tabIndex={0}
      onScroll={({ currentTarget: box }) =>
        onMove(box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_END_PX)
      }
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
      {hasUnseen && (
        <div className="sticky bottom-0 mt-3 flex justify-center">
          <Button
            size="sm"
            onClick={() => boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight })}
          >
            <ArrowDown size={18} />
            Mensagem nova
          </Button>
        </div>
      )}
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
function useStickToEnd(messages: ChatMessage[], isAtEnd: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const before = useRef({ height: 0, firstId: "", lastId: "" });
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const { height, ...last } = before.current;
    const [firstId, lastId] = [messages[0]?.id ?? "", messages.at(-1)?.id ?? ""];
    if (isAtEnd && lastId !== last.lastId) box.scrollTop = box.scrollHeight;
    // Vieram as anteriores: o que a pessoa lia continua no mesmo lugar.
    else if (firstId !== last.firstId) box.scrollTop += box.scrollHeight - height;
    before.current = { height: box.scrollHeight, firstId, lastId };
  }, [messages, isAtEnd]);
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
        <p className="wrap-anywhere whitespace-pre-wrap">
          {text ?? <em>Texto apagado: passou do prazo</em>}
        </p>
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
