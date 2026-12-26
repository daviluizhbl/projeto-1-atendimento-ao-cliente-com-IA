import { cn } from "cn";
import Link from "next/link";
import type {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
} from "@/generated/prisma/enums";
import { formatPhone, formatTime } from "@/lib/format";
import { localDate } from "@/lib/time";
import { inboxLink, type InboxPlace } from "./inbox-place";
import { CATEGORY_LABELS, PRIORITY_LABELS, SITUATION_LABELS } from "./labels";

export interface ConversationItem {
  id: string;
  status: ConversationStatus;
  category: ConversationCategory | null;
  priority: ConversationPriority;
  lastMessageAt: Date;
  customer: { id: string; name: string | null; phone: string | null };
  assignedTo: { id: string; name: string } | null;
  lastMessage: { direction: "inbound" | "outbound"; text: string | null } | null;
}

export const contactName = ({ name, phone }: ConversationItem["customer"]): string =>
  name ?? (phone ? formatPhone(phone) : "Cliente sem nome");

interface ConversationListProps {
  title: string;
  titleId: string;
  /** Todas esperam pela equipe: o título diz por elas. */
  isWaiting?: boolean;
  conversations: ConversationItem[];
  place: InboxPlace;
  timezone: string;
  now: Date;
}

export function ConversationList({
  title,
  titleId,
  isWaiting = false,
  conversations,
  place,
  timezone,
  now,
}: ConversationListProps) {
  return (
    <section>
      <h2
        id={titleId}
        className={cn(
          "mb-1.5 text-sm font-semibold",
          isWaiting
            ? "w-fit rounded-sm bg-highlight px-2 text-highlight-foreground"
            : "px-2 text-muted-foreground",
        )}
      >
        {title}
      </h2>
      <ul role="list" aria-labelledby={titleId} className="divide-y border-y">
        {conversations.map((conversation) => (
          <ConversationRow key={conversation.id} {...{ conversation, place, timezone, now }} />
        ))}
      </ul>
    </section>
  );
}

interface ConversationRowProps {
  conversation: ConversationItem;
  place: InboxPlace;
  timezone: string;
  now: Date;
}

function ConversationRow({ conversation, place, timezone, now }: ConversationRowProps) {
  const { id, status, category, priority, customer, assignedTo, lastMessage, lastMessageAt } =
    conversation;
  const isOpen = id === place.conversationId;
  return (
    <li>
      <Link
        href={inboxLink({ ...place, conversationId: id })}
        aria-current={isOpen ? "true" : undefined}
        className={cn(
          "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-2 py-2.5 -outline-offset-2 transition-colors hover:bg-muted",
          isOpen && "bg-muted",
        )}
      >
        <span className="truncate font-semibold">{contactName(customer)}</span>
        <time
          dateTime={lastMessageAt.toISOString()}
          className="text-sm text-muted-foreground tabular-nums"
        >
          {shortMoment(lastMessageAt, now, timezone)}
        </time>
        <span className="col-span-2 truncate text-sm">
          {lastMessage?.direction === "outbound" && (
            <span className="text-muted-foreground">Resposta: </span>
          )}
          {lastMessage?.text ?? "Texto apagado: passou do prazo"}
        </span>
        <span className="col-span-2 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
          {status !== "waiting_human" && (
            <span>
              {status === "human" && assignedTo
                ? `Com ${assignedTo.name}`
                : SITUATION_LABELS[status]}
            </span>
          )}
          {status === "human" && lastMessage?.direction === "inbound" && (
            <span className="rounded-sm bg-highlight px-1.5 font-semibold text-highlight-foreground">
              Sem resposta
            </span>
          )}
          {category && <span>{CATEGORY_LABELS[category]}</span>}
          <PriorityLabel priority={priority} />
        </span>
      </Link>
    </li>
  );
}

/** Só a alta se destaca: se todas gritassem, nenhuma seria ouvida. */
export const PriorityLabel = ({ priority }: { priority: ConversationPriority }) => (
  <span
    className={cn(
      priority === "alta" &&
        "rounded-sm border border-foreground px-1.5 font-semibold text-foreground",
    )}
  >
    Prioridade {PRIORITY_LABELS[priority].toLowerCase()}
  </span>
);

/** Hoje, a hora; antes disso, o dia. */
function shortMoment(instant: Date, now: Date, timezone: string): string {
  const date = localDate(instant, timezone);
  if (date === localDate(now, timezone)) return formatTime(instant, timezone);
  return date.split("-").slice(1).reverse().join("/");
}
