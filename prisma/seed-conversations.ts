import type { PrismaClient } from "@/generated/prisma/client";
import type {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
} from "@/generated/prisma/enums";
import type { HandoffReason } from "@/server/modules/conversations/handoff";

// Uma conversa em cada situação da caixa de entrada, para o painel não abrir vazio. Tudo fictício.

type Line = [minutesAgo: number, author: "customer" | "ai" | "user", text: string];

interface Chat {
  /** A posição do cliente na lista do seed. */
  customer: number;
  status: ConversationStatus;
  category: ConversationCategory;
  priority?: ConversationPriority;
  lines: Line[];
  /** Por que o robô chamou a equipe, e o que a IA sugeriu responder. */
  handoff?: { reason: HandoffReason; draft: string };
}

const HOUR = 60;
const DAY = 24 * HOUR;
/** O texto do robô ao parar, como em `respond.ts`. */
const CALLED_TEAM =
  "Vou chamar alguém da equipe para continuar por aqui.\n\nPara voltar ao atendimento automático, responda MENU.";

const CHATS: Chat[] = [
  {
    customer: 12,
    status: "waiting_human",
    category: "reclamacoes",
    priority: "alta",
    lines: [
      [18, "customer", "Boa tarde. Cortei aí na semana passada e um lado ficou maior que o outro."],
      [17, "customer", "Queria reclamar com o responsável"],
      [17, "ai", CALLED_TEAM],
    ],
    handoff: {
      reason: "sensitive",
      draft:
        "Oi, Renata! Sentimos muito pelo corte. Queremos entender o que aconteceu e acertar com você. Pode contar mais?",
    },
  },
  {
    customer: 20,
    status: "waiting_human",
    category: "financeiro",
    lines: [
      [46, "customer", "Oi, vocês dão nota fiscal? Preciso para o reembolso da empresa"],
      [46, "ai", CALLED_TEAM],
    ],
    handoff: {
      reason: "not_automated",
      draft: "Oi, Caio! Vou conferir com a equipe sobre a nota fiscal e já respondo por aqui.",
    },
  },
  {
    customer: 11,
    status: "human",
    category: "suporte",
    lines: [
      [2 * HOUR, "customer", "Acho que esqueci meu boné aí ontem, um azul"],
      [2 * HOUR - 1, "ai", CALLED_TEAM],
      [2 * HOUR - 9, "user", "Oi, Paulo! Achamos, sim. Está guardado no balcão."],
      [2 * HOUR - 12, "customer", "Boa! Passo aí no fim do dia"],
    ],
  },
  {
    customer: 23,
    status: "automated",
    category: "agendamento",
    lines: [
      [3 * HOUR, "customer", "oi quanto custa o corte?"],
      [3 * HOUR, "ai", "Corte masculino: R$ 45,00, 30 min. Quer marcar um horário?"],
    ],
  },
  {
    customer: 15,
    status: "closed",
    category: "suporte",
    lines: [
      [2 * DAY, "customer", "Vocês abrem no domingo?"],
      [2 * DAY, "ai", "Abrimos aos domingos, das 09:00 às 14:00."],
      [2 * DAY - 3, "customer", "obrigada!"],
    ],
  },
];

interface SeedConversationsInput {
  tenantId: string;
  channelId: string;
  customerIds: string[];
  /** Quem da equipe responde nas conversas assumidas. */
  memberId: string;
  now: Date;
}

export async function seedConversations(
  prisma: PrismaClient,
  { tenantId, channelId, customerIds, memberId, now }: SeedConversationsInput,
): Promise<void> {
  const ago = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);

  for (const { customer, status, category, priority, lines, handoff } of CHATS) {
    const customerId = customerIds[customer];
    if (!customerId) continue;
    const lastMessageAt = ago(lines.at(-1)?.[0] ?? 0);
    const { id: conversationId } = await prisma.conversation.create({
      data: {
        tenantId,
        channelId,
        customerId,
        status,
        category,
        priority,
        lastMessageAt,
        assignedToId: status === "human" ? memberId : null,
      },
    });
    for (const [minutes, author, body] of lines) {
      const createdAt = ago(minutes);
      const received = { direction: "inbound", status: "received", handledAt: createdAt } as const;
      const sent = { direction: "outbound", status: "read", sentAt: createdAt } as const;
      await prisma.message.create({
        data: {
          tenantId,
          conversationId,
          body,
          createdAt,
          authorType: author,
          authorId: author === "user" ? memberId : null,
          ...(author === "customer" ? received : sent),
        },
      });
    }
    if (!handoff) continue;
    const draft = { direction: "outbound", status: "draft", authorType: "ai" } as const;
    await prisma.message.create({
      data: {
        ...draft,
        tenantId,
        conversationId,
        body: handoff.draft,
        createdAt: lastMessageAt,
      },
    });
    await prisma.auditLog.create({
      data: {
        tenantId,
        entityType: "conversation",
        entityId: conversationId,
        action: "handed_over",
        actorType: "system",
        after: { reason: handoff.reason, category, priority },
        createdAt: lastMessageAt,
      },
    });
  }
}
