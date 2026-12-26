import { subHours } from "date-fns";
import { buildContext, MAX_MESSAGES } from "@/server/modules/ai/context";
import type { PromptContext } from "@/server/modules/ai/prompts";
import { withTenant } from "@/server/platform/db";
import { textOf, type Turn } from "./open-turn";

const HISTORY_HOURS = 24;

/** A conversa como a IA a recebe. */
export async function describeForAi(turn: Turn): Promise<PromptContext> {
  const { desk, catalog, conversation, settings, unread, writtenAt, plan } = turn;
  const { tenantId } = desk;
  const recent = await withTenant(tenantId, (db) =>
    db.message.findMany({
      where: {
        tenantId,
        conversationId: conversation.id,
        id: { notIn: unread.map(({ id }) => id) },
        // Só o que os dois lados chegaram a ver.
        status: { in: ["received", "sent", "delivered", "read"] },
        createdAt: { gt: subHours(writtenAt, HISTORY_HOURS) },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_MESSAGES,
      select: { direction: true, body: true },
    }),
  );
  return buildContext({
    catalog,
    assistant: settings,
    writtenAt,
    goal: plan?.goal ?? null,
    history: recent.reverse().map(({ direction, body }) => ({
      from: direction === "inbound" ? "customer" : "business",
      text: body ?? "",
    })),
    messages: unread.map(({ body }) => textOf(body)),
  });
}
