import type {
  ActorType,
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
  MessageStatus,
} from "@/generated/prisma/enums";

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
  draft: { id: string; text: string } | null;
  messages: ChatMessage[];
}

/** A conversa aberta, diante de quem a lê. */
export interface Reading {
  conversation: OpenConversation;
  /** Quem está vendo. */
  memberId: string;
  /** A última mensagem do cliente que passou pela tela, e não a última que chegou. */
  seenId: string | null;
}

export const isMine = ({ conversation, memberId }: Reading): boolean =>
  conversation.status === "human" && conversation.assignedTo?.id === memberId;
